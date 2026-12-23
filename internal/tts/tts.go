// Package tts turns Korean text into a wav file, caching every result on disk.
//
// Synthesis is the slowest thing in the app and its output never changes for
// the same input, so the cache is not an optimization — it is the reason audio
// feels instant after the first pass. A pre-warm run over a chapter's vocab
// makes every card in that chapter silent-fast forever.
package tts

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/unicode/norm"
)

// Errors callers distinguish. The first two mean the request was bad, not the
// sidecar; ErrSidecarDown means the sidecar failed recently and was not asked
// again.
var (
	ErrEmptyText   = errors.New("text is empty")
	ErrTextTooLong = errors.New("text is too long")
	ErrSidecarDown = errors.New("tts sidecar is down")
)

// MaxTextLen caps a single synthesis request, in bytes. It fits the longest
// passage with room to spare — Hangul is three bytes a syllable, so this is
// several paragraphs — and still stops a runaway caller from tying up the
// sidecar's single model for everyone.
const MaxTextLen = 2000

// Timeouts for one synthesis request.
//
// ServeTimeout is what a click on a play button waits for. Steady-state
// synthesis of a word or sentence takes well under a second on the GPU, so
// anything past a few seconds is a sidecar that is wedged or still loading, and
// holding the request open longer only makes the button look broken.
//
// PrewarmTimeout is for the -prewarm batch, where nobody is waiting on a
// single clip and the sidecar's first request loads the model from disk.
const (
	ServeTimeout   = 5 * time.Second
	PrewarmTimeout = 120 * time.Second
)

// DownFor is how long a failure to reach the sidecar is remembered. Without
// it, every play button on a page waits out its own timeout against a sidecar
// already known to be gone; with it, the second click fails at once and the
// sidecar is tried again half a minute later.
const DownFor = 30 * time.Second

// healthTimeout bounds the liveness probe in Status. The sidecar's /health is
// served by its own thread and never waits on the model, so a slow answer is
// as good as none.
const healthTimeout = time.Second

type Cache struct {
	// Dir holds the wav files. Created on first use.
	Dir string
	// SidecarURL is the base URL of the Python synthesis service.
	SidecarURL string
	// Voice selects the sidecar voice. It is part of the cache key, so
	// changing it does not serve audio in the previous voice.
	Voice  string
	Client *http.Client
	// Timeout bounds one synthesis request, scaled up for long texts — see
	// timeoutFor. Zero means no limit beyond the request's own context.
	Timeout time.Duration
	// DownFor is how long a transport failure stops further synthesis
	// attempts. Zero disables the memory, which is what a batch wants: it has
	// its own long timeout and should try every word.
	DownFor time.Duration

	mu        sync.Mutex
	downUntil time.Time

	// turn is held while a clip is made. The sidecar makes one at a time, so
	// clips asked for together queue up either way; waiting here, before the
	// clock starts, keeps the last of them from timing out behind the others
	// and passing for an outage.
	turn chan struct{}
}

// New returns a cache tuned for serving clicks: a short timeout and a
// remembered outage. A batch caller such as -prewarm raises Timeout to
// PrewarmTimeout and sets DownFor to zero.
func New(dir, sidecarURL, voice string) *Cache {
	return &Cache{
		Dir:        dir,
		SidecarURL: strings.TrimRight(sidecarURL, "/"),
		Voice:      voice,
		// No client-level timeout: each request gets its own through its
		// context, so serving and prewarming can differ on one Cache type.
		Client:  &http.Client{},
		Timeout: ServeTimeout,
		DownFor: DownFor,
		turn:    make(chan struct{}, 1),
	}
}

// Path returns the wav file for text, synthesizing it if it is not cached yet.
//
// Text is NFC-normalized first. Hangul typed through some IMEs, or pasted
// from macOS, arrives as decomposed jamo that render identically but are
// different bytes; without normalizing, the same word would be synthesized and
// cached twice, and a prewarmed clip would miss.
func (c *Cache) Path(ctx context.Context, text string) (string, error) {
	text = norm.NFC.String(text)
	if text == "" {
		return "", ErrEmptyText
	}
	if len(text) > MaxTextLen {
		return "", fmt.Errorf("%w: %d bytes, limit is %d", ErrTextTooLong, len(text), MaxTextLen)
	}

	path := filepath.Join(c.Dir, c.key(text)+".wav")
	if playable(path) {
		return path, nil
	}

	// Checked after the cache, so a prewarmed clip still plays while the
	// sidecar is stopped.
	down := fmt.Errorf("%w at %s; retrying shortly", ErrSidecarDown, c.SidecarURL)
	if c.isDown() {
		return "", down
	}
	select {
	case c.turn <- struct{}{}:
		defer func() { <-c.turn }()
	case <-ctx.Done():
		return "", ctx.Err() // moved on before its turn came
	}
	// Whoever was ahead may have made this very clip, or found the sidecar gone.
	if playable(path) {
		return path, nil
	}
	if c.isDown() {
		return "", down
	}
	if c.DownFor > 0 {
		// The sidecar finishes what it has started, wanted or not. Giving up on
		// it would lose the clip and hand its delay to the next one. A batch
		// has nobody behind it, and stops at Ctrl-C.
		ctx = context.WithoutCancel(ctx)
	}

	audio, err := c.synthesize(ctx, text)
	if err != nil {
		return "", err
	}
	if err := c.write(path, audio); err != nil {
		return "", err
	}
	return path, nil
}

// Has reports whether the clip for text is in the cache, so that it plays with
// no sidecar at all.
func (c *Cache) Has(text string) bool {
	return playable(filepath.Join(c.Dir, c.key(norm.NFC.String(text))+".wav"))
}

// Status reports whether audio can be served: sidecar is true when the
// sidecar answers its health check within a second, and cached is true when
// the cache already holds at least one clip, which plays with no sidecar at
// all. It never takes longer than the health check's own timeout.
//
// A healthy answer also clears a remembered outage, so restarting the sidecar
// is noticed by the next status check rather than half a minute later.
func (c *Cache) Status(ctx context.Context) (sidecar, cached bool) {
	return c.Up(ctx), c.HasAny()
}

// Up is the sidecar half of Status.
func (c *Cache) Up(ctx context.Context) bool {
	if !c.probe(ctx) {
		return false
	}
	c.mu.Lock()
	c.downUntil = time.Time{}
	c.mu.Unlock()
	return true
}

func (c *Cache) probe(ctx context.Context) bool {
	ctx, cancel := context.WithTimeout(ctx, healthTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.SidecarURL+"/health", nil)
	if err != nil {
		return false
	}
	resp, err := c.Client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, io.LimitReader(resp.Body, 4096))
	return resp.StatusCode == http.StatusOK
}

// HasAny reports whether Dir holds at least one finished clip. It
// reads the directory in small batches and stops at the first wav, so a cache
// of thousands of clips costs no more than one of a few. Temporary files from
// a write in progress do not count.
func (c *Cache) HasAny() bool {
	d, err := os.Open(c.Dir)
	if err != nil {
		return false
	}
	defer d.Close()
	for {
		entries, err := d.ReadDir(64)
		for _, e := range entries {
			if !e.IsDir() && strings.HasSuffix(e.Name(), ".wav") {
				return true
			}
		}
		if err != nil {
			return false
		}
	}
}

// isWAV reports whether data starts the way a wav file does. A cached clip is
// kept for good, so an error page answered with a 200 must never become one.
func isWAV(data []byte) bool {
	return len(data) > 12 && string(data[:4]) == "RIFF" && string(data[8:12]) == "WAVE"
}

// playable reports whether path holds a clip. An empty or damaged file counts
// as missing, so it is synthesized again instead of failing on every play.
func playable(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	head := make([]byte, 13)
	n, _ := io.ReadFull(f, head)
	return isWAV(head[:n])
}

func (c *Cache) isDown() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return time.Now().Before(c.downUntil)
}

func (c *Cache) markDown() {
	if c.DownFor <= 0 {
		return
	}
	c.mu.Lock()
	c.downUntil = time.Now().Add(c.DownFor)
	c.mu.Unlock()
}

// timeoutFor scales Timeout with the length of the text: one Timeout per 500
// bytes, so a word or sentence gets the short limit and a full passage (up to
// MaxTextLen, four times that) gets proportionally longer to synthesize.
func (c *Cache) timeoutFor(text string) time.Duration {
	if c.Timeout <= 0 {
		return 0
	}
	return c.Timeout * time.Duration(1+(len(text)-1)/500)
}

// key hashes voice and text together. Two texts never collide, and the same
// text in a different voice gets its own file.
func (c *Cache) key(text string) string {
	sum := sha256.Sum256([]byte(c.Voice + "\x00" + text))
	return hex.EncodeToString(sum[:16])
}

func (c *Cache) synthesize(ctx context.Context, text string) ([]byte, error) {
	body, err := json.Marshal(map[string]string{"text": text, "voice": c.Voice})
	if err != nil {
		return nil, err
	}

	reqCtx := ctx
	if d := c.timeoutFor(text); d > 0 {
		var cancel context.CancelFunc
		reqCtx, cancel = context.WithTimeout(ctx, d)
		defer cancel()
	}

	req, err := http.NewRequestWithContext(reqCtx, http.MethodPost, c.SidecarURL+"/synth", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := c.Client.Do(req)
	if err != nil {
		// Remember the outage only when the sidecar is to blame. If the
		// caller's own context ended — the browser navigated away — the
		// sidecar may be fine, and the next click should still try it.
		if ctx.Err() == nil {
			c.markDown()
		}
		return nil, fmt.Errorf("tts sidecar unreachable at %s: %w", c.SidecarURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		detail, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return nil, fmt.Errorf("tts sidecar returned %s: %s", resp.Status, bytes.TrimSpace(detail))
	}

	audio, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, fmt.Errorf("read synthesized audio: %w", err)
	}
	if len(audio) == 0 {
		return nil, errors.New("tts sidecar returned no audio")
	}
	if !isWAV(audio) {
		return nil, errors.New("tts sidecar returned something that is not a wav file")
	}
	return audio, nil
}

// write saves audio atomically: a crash or a second request racing this one
// must never leave a truncated wav in the cache, because nothing would ever
// invalidate it and every later play would be silent.
func (c *Cache) write(path string, audio []byte) error {
	if err := os.MkdirAll(c.Dir, 0o755); err != nil {
		return fmt.Errorf("create cache dir: %w", err)
	}

	tmp, err := os.CreateTemp(c.Dir, "synth-*.wav.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name()) // no-op once the rename succeeds

	if _, err := tmp.Write(audio); err != nil {
		tmp.Close()
		return err
	}
	// On the disk before it gets its final name, or a power cut could leave
	// that name on an empty file.
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	if err := os.Rename(tmp.Name(), path); err != nil {
		// Two requests for one uncached clip both synthesize it. On Windows
		// the second rename is refused while the first request is still
		// reading the file, but the clip it wanted is there.
		if playable(path) {
			return nil
		}
		return err
	}
	return nil
}
