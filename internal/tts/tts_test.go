package tts

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/text/unicode/norm"
)

// fakeSidecar counts synthesis calls so tests can prove the cache is used.
func fakeSidecar(t *testing.T, audio []byte, status int) (*httptest.Server, *atomic.Int64) {
	t.Helper()
	var calls atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if status != http.StatusOK {
			http.Error(w, "synthesis failed", status)
			return
		}
		w.Header().Set("Content-Type", "audio/wav")
		w.Write(audio)
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

func TestSynthesizesOnceThenServesFromDisk(t *testing.T) {
	srv, calls := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	c := New(t.TempDir(), srv.URL, "kf_a")
	ctx := context.Background()

	path, err := c.Path(ctx, "안녕하세요")
	if err != nil {
		t.Fatalf("first Path: %v", err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("cache file missing: %v", err)
	}
	if string(got) != "RIFF....WAVEfake" {
		t.Errorf("cached bytes = %q", got)
	}

	// Second request for the same text must not reach the sidecar.
	again, err := c.Path(ctx, "안녕하세요")
	if err != nil {
		t.Fatalf("second Path: %v", err)
	}
	if again != path {
		t.Errorf("path changed between calls: %s vs %s", path, again)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("sidecar called %d times, want 1", n)
	}
}

// Changing the voice must not serve audio in the old one.
func TestVoiceIsPartOfTheCacheKey(t *testing.T) {
	srv, calls := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	dir := t.TempDir()
	ctx := context.Background()

	a, err := New(dir, srv.URL, "voice-one").Path(ctx, "하나")
	if err != nil {
		t.Fatal(err)
	}
	b, err := New(dir, srv.URL, "voice-two").Path(ctx, "하나")
	if err != nil {
		t.Fatal(err)
	}
	if a == b {
		t.Error("both voices resolved to the same file")
	}
	if n := calls.Load(); n != 2 {
		t.Errorf("sidecar called %d times, want 2", n)
	}
}

func TestDistinctTextsGetDistinctFiles(t *testing.T) {
	srv, _ := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	c := New(t.TempDir(), srv.URL, "kf_a")
	ctx := context.Background()

	a, err := c.Path(ctx, "하나")
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.Path(ctx, "둘")
	if err != nil {
		t.Fatal(err)
	}
	if a == b {
		t.Error("different texts collided on one file")
	}
}

func TestRejectsEmptyAndOverlongText(t *testing.T) {
	srv, calls := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	c := New(t.TempDir(), srv.URL, "kf_a")
	ctx := context.Background()

	if _, err := c.Path(ctx, ""); !errors.Is(err, ErrEmptyText) {
		t.Errorf("empty text returned %v, want ErrEmptyText", err)
	}
	if _, err := c.Path(ctx, strings.Repeat("가", MaxTextLen)); err == nil {
		t.Error("overlong text was accepted")
	}
	if n := calls.Load(); n != 0 {
		t.Errorf("sidecar called %d times for invalid input, want 0", n)
	}
}

// A failed synthesis must leave nothing behind: a cached empty or partial wav
// would never be retried and would play as silence forever.
func TestFailureCachesNothing(t *testing.T) {
	dir := t.TempDir()

	srv, _ := fakeSidecar(t, nil, http.StatusInternalServerError)
	if _, err := New(dir, srv.URL, "kf_a").Path(context.Background(), "하나"); err == nil {
		t.Fatal("Path succeeded despite a sidecar error")
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Errorf("cache dir holds %d files after a failure, want 0", len(entries))
	}
}

func TestEmptyAudioIsRejected(t *testing.T) {
	srv, _ := fakeSidecar(t, []byte{}, http.StatusOK)
	if _, err := New(t.TempDir(), srv.URL, "kf_a").Path(context.Background(), "하나"); err == nil {
		t.Error("empty audio was accepted and cached")
	}
}

func TestUnreachableSidecar(t *testing.T) {
	// Port 1 is reserved and nothing listens there.
	c := New(t.TempDir(), "http://localhost:1", "kf_a")
	_, err := c.Path(context.Background(), "하나")
	if err == nil {
		t.Fatal("Path succeeded with no sidecar running")
	}
	if !strings.Contains(err.Error(), "unreachable") {
		t.Errorf("error = %v, want it to name the unreachable sidecar", err)
	}
}

// Decomposed Hangul (separate jamo, as some IMEs and macOS paste produce) is
// the same word as its composed form and must hit the same cached clip.
func TestDecomposedHangulSharesTheCachedClip(t *testing.T) {
	srv, calls := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	c := New(t.TempDir(), srv.URL, "kf_a")
	ctx := context.Background()

	composed := "한국어"
	decomposed := norm.NFD.String(composed)
	if decomposed == composed {
		t.Fatal("fixture is not decomposed")
	}

	a, err := c.Path(ctx, composed)
	if err != nil {
		t.Fatal(err)
	}
	b, err := c.Path(ctx, decomposed)
	if err != nil {
		t.Fatal(err)
	}
	if a != b {
		t.Errorf("composed and decomposed text cached as %s and %s", a, b)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("sidecar called %d times, want 1", n)
	}
}

// A sidecar that accepts the connection and never answers must not hold a
// play request for long, and once it has failed, further clicks must fail at
// once instead of each waiting out the timeout again.
func TestHungSidecarFailsFastAndIsRemembered(t *testing.T) {
	release := make(chan struct{})
	var calls atomic.Int64
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(func() { close(release); srv.Close() })

	c := New(t.TempDir(), srv.URL, "kf_a")
	c.Timeout = 100 * time.Millisecond
	ctx := context.Background()

	start := time.Now()
	if _, err := c.Path(ctx, "하나"); err == nil {
		t.Fatal("Path succeeded against a hung sidecar")
	}
	if took := time.Since(start); took > 2*time.Second {
		t.Errorf("first request took %v, want about the 100ms timeout", took)
	}

	start = time.Now()
	_, err := c.Path(ctx, "둘")
	if !errors.Is(err, ErrSidecarDown) {
		t.Fatalf("second request returned %v, want ErrSidecarDown", err)
	}
	if took := time.Since(start); took > 50*time.Millisecond {
		t.Errorf("remembered outage took %v to report, want immediate", took)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("sidecar called %d times, want 1: the outage should be remembered", n)
	}
}

// A clip already on disk plays while the sidecar is down: the outage memory
// guards synthesis, not the cache.
func TestCachedClipPlaysDuringOutage(t *testing.T) {
	dir := t.TempDir()
	srv, _ := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	if _, err := New(dir, srv.URL, "kf_a").Path(context.Background(), "하나"); err != nil {
		t.Fatal(err)
	}

	c := New(dir, "http://localhost:1", "kf_a")
	if _, err := c.Path(context.Background(), "둘"); err == nil {
		t.Fatal("uncached text synthesized with no sidecar")
	}
	if _, err := c.Path(context.Background(), "하나"); err != nil {
		t.Errorf("cached clip refused during an outage: %v", err)
	}
}

// A batch caller turns the memory off so one failure does not skip the next
// thirty seconds of words.
func TestOutageMemoryCanBeDisabled(t *testing.T) {
	srv, _ := fakeSidecar(t, nil, http.StatusOK)
	srv.Close() // closed: every request fails to connect

	c := New(t.TempDir(), srv.URL, "kf_a")
	c.DownFor = 0
	for _, text := range []string{"하나", "둘"} {
		if _, err := c.Path(context.Background(), text); errors.Is(err, ErrSidecarDown) {
			t.Errorf("%s: got ErrSidecarDown with the memory disabled", text)
		}
	}
}

// A sidecar answering an error status is up — it rejected this request — so
// the next request must still be tried.
func TestErrorStatusIsNotAnOutage(t *testing.T) {
	srv, calls := fakeSidecar(t, nil, http.StatusInternalServerError)
	c := New(t.TempDir(), srv.URL, "kf_a")
	c.Path(context.Background(), "하나")
	c.Path(context.Background(), "둘")
	if n := calls.Load(); n != 2 {
		t.Errorf("sidecar called %d times, want 2", n)
	}
}

func TestStatus(t *testing.T) {
	health := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/health" {
			http.NotFound(w, r)
			return
		}
		w.Write([]byte(`{"status":"ok"}`))
	}))
	t.Cleanup(health.Close)
	ctx := context.Background()

	t.Run("sidecar up, empty cache", func(t *testing.T) {
		sidecar, cached := New(t.TempDir(), health.URL, "").Status(ctx)
		if !sidecar || cached {
			t.Errorf("got sidecar=%v cached=%v, want true/false", sidecar, cached)
		}
	})

	t.Run("sidecar down, empty cache", func(t *testing.T) {
		sidecar, cached := New(t.TempDir(), "http://localhost:1", "").Status(ctx)
		if sidecar || cached {
			t.Errorf("got sidecar=%v cached=%v, want false/false", sidecar, cached)
		}
	})

	t.Run("sidecar down, prewarmed cache", func(t *testing.T) {
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "abc.wav"), []byte("RIFF"), 0o644); err != nil {
			t.Fatal(err)
		}
		// A half-written temp file alone is not a clip.
		if err := os.WriteFile(filepath.Join(dir, "synth-1.wav.tmp"), []byte("RI"), 0o644); err != nil {
			t.Fatal(err)
		}
		sidecar, cached := New(dir, "http://localhost:1", "").Status(ctx)
		if sidecar || !cached {
			t.Errorf("got sidecar=%v cached=%v, want false/true", sidecar, cached)
		}
	})

	t.Run("missing cache dir", func(t *testing.T) {
		_, cached := New(filepath.Join(t.TempDir(), "absent"), "http://localhost:1", "").Status(ctx)
		if cached {
			t.Error("a missing directory reported cached audio")
		}
	})

	t.Run("hung sidecar is bounded", func(t *testing.T) {
		release := make(chan struct{})
		hung := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			select {
			case <-release:
			case <-r.Context().Done():
			}
		}))
		t.Cleanup(func() { close(release); hung.Close() })

		start := time.Now()
		if sidecar, _ := New(t.TempDir(), hung.URL, "").Status(ctx); sidecar {
			t.Error("a sidecar that never answered was reported up")
		}
		if took := time.Since(start); took > 2*time.Second {
			t.Errorf("status took %v, want about a second at most", took)
		}
	})

	t.Run("a healthy probe clears a remembered outage", func(t *testing.T) {
		c := New(t.TempDir(), health.URL, "")
		c.markDown()
		if !c.isDown() {
			t.Fatal("markDown did not take")
		}
		c.Status(ctx)
		if c.isDown() {
			t.Error("outage still remembered after the sidecar answered its health check")
		}
	})
}

// A cached clip is kept for good, so nothing but a wav may become one, and a
// damaged one must not silence its word for ever.
func TestOnlyWavsAreCachedAndDamagedClipsAreReplaced(t *testing.T) {
	ctx := context.Background()
	page, _ := fakeSidecar(t, []byte("<html>proxy error</html>"), http.StatusOK)
	dir := t.TempDir()
	if _, err := New(dir, page.URL, "").Path(ctx, "나"); err == nil {
		t.Error("an HTML page was accepted as a clip")
	}
	if left, _ := os.ReadDir(dir); len(left) != 0 {
		t.Errorf("%d files left in the cache", len(left))
	}

	srv, calls := fakeSidecar(t, []byte("RIFF....WAVEfake"), http.StatusOK)
	c := New(dir, srv.URL, "")
	path, err := c.Path(ctx, "나")
	if err != nil {
		t.Fatal(err)
	}
	for _, damaged := range []string{"", "RIFF", "<html>proxy error</html>"} {
		before := calls.Load()
		if err := os.WriteFile(path, []byte(damaged), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, err := c.Path(ctx, "나"); err != nil {
			t.Fatal(err)
		}
		if got, _ := os.ReadFile(path); string(got) != "RIFF....WAVEfake" || calls.Load() != before+1 {
			t.Errorf("clip holding %q was not replaced", damaged)
		}
	}
}

// Clicking through words faster than the sidecar can say them is not an outage:
// clips nobody waits for any more are skipped, and the last one still plays.
func TestQuickClicksAreNotAnOutage(t *testing.T) {
	var calls atomic.Int32
	var one sync.Mutex
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		one.Lock()
		defer one.Unlock()
		time.Sleep(60 * time.Millisecond)
		w.Write([]byte("RIFF....WAVEfake"))
	}))
	defer srv.Close()
	c := New(t.TempDir(), srv.URL, "")
	c.Timeout = 150 * time.Millisecond

	var wg sync.WaitGroup
	for i := range 8 {
		ctx, cancel := context.WithCancel(context.Background())
		wg.Add(1)
		go func() {
			defer wg.Done()
			c.Path(ctx, fmt.Sprintf("단어%d", i))
		}()
		time.Sleep(10 * time.Millisecond)
		cancel()
	}
	if _, err := c.Path(context.Background(), "마지막"); err != nil {
		t.Errorf("the last word: %v", err)
	}
	wg.Wait()
	if c.isDown() || calls.Load() > 4 {
		t.Errorf("down %v after %d clips, want the sidecar up and most clips skipped", c.isDown(), calls.Load())
	}
}
