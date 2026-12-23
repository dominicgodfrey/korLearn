package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"golang.org/x/text/unicode/norm"

	"github.com/dominicgodfrey/korLearn/internal/llm"
	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/store"
	"github.com/dominicgodfrey/korLearn/internal/tts"
)

// gradingServer is a server whose one chapter has a passage question to grade,
// wired to the given grader (nil for none) and returning the question's id.
func gradingServer(t *testing.T, grader *llm.Client) (*httptest.Server, int64) {
	t.Helper()
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion,
		Book:          "Fixture Book",
		LessonNo:      1,
		Position:      1,
		Title:         "Fixture",
		Vocab:         []seed.Vocab{{Korean: "학생", English: []string{"student"}, POS: "noun"}},
		Passages: []seed.Passage{{
			Korean:    "저는 학생이에요.",
			Questions: []seed.PassageQuestion{{Q: "누가 학생이에요?", Reference: "저는 학생이에요."}},
		}},
	}
	if err := db.LoadLessons(context.Background(), []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	var question int64
	if err := db.QueryRow(`SELECT id FROM passage_questions`).Scan(&question); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer(New(db, nil, grader).Routes())
	t.Cleanup(srv.Close)
	return srv, question
}

func gradeBody(question int64, answer string) string {
	b, _ := json.Marshal(map[string]any{"questionId": question, "answer": answer})
	return string(b)
}

// The 503 is shown to the learner as-is. It used to carry the raw Go dial
// error ("dial tcp [::1]:11434: connect: connection refused"), which is
// noise to them; the cause belongs in the log.
func TestGradeOfflineMessageIsForTheLearner(t *testing.T) {
	for name, grader := range map[string]*llm.Client{
		"not configured": nil,
		"unreachable":    llm.New("http://localhost:1", "model"),
	} {
		t.Run(name, func(t *testing.T) {
			srv, question := gradingServer(t, grader)
			var body map[string]string
			code := post(t, srv, "/api/grade", gradeBody(question, "저는 학생이에요."), &body)
			if code != http.StatusServiceUnavailable {
				t.Fatalf("status = %d, want 503", code)
			}
			if body["error"] != "Automatic grading is offline right now." {
				t.Errorf("error = %q, want the fixed learner-facing message", body["error"])
			}
		})
	}
}

// fakeOllama answers the two endpoints the grader uses and records the last
// prompt it was sent.
func fakeOllama(t *testing.T) (*httptest.Server, func() string) {
	t.Helper()
	var mu sync.Mutex
	var last string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/tags":
			w.Write([]byte(`{"models":[{"name":"model"}]}`))
		case "/api/generate":
			var req struct {
				Prompt string `json:"prompt"`
			}
			json.NewDecoder(r.Body).Decode(&req)
			mu.Lock()
			last = req.Prompt
			mu.Unlock()
			rubric := `{"comprehension":true,"grammarIssues":[],"vocabIssues":[],"corrected":"저는 학생이에요.","score":3}`
			json.NewEncoder(w).Encode(map[string]any{"response": rubric, "done": true})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv, func() string { mu.Lock(); defer mu.Unlock(); return last }
}

// Decomposed Hangul looks identical but is different bytes. Graded raw, it
// reaches the model and the lexicon checks as something other than the word
// that was typed.
func TestGradeNormalizesDecomposedHangul(t *testing.T) {
	ollama, lastPrompt := fakeOllama(t)
	srv, question := gradingServer(t, llm.New(ollama.URL, "model"))

	composed := "저는 학생이에요."
	decomposed := norm.NFD.String(composed)
	if code := post(t, srv, "/api/grade", gradeBody(question, decomposed), nil); code != http.StatusOK {
		t.Fatalf("status = %d, want 200", code)
	}
	prompt := lastPrompt()
	if !strings.Contains(prompt, composed) {
		t.Error("the prompt does not contain the answer in composed form")
	}
	if strings.Contains(prompt, decomposed) {
		t.Error("the prompt still contains the decomposed answer")
	}
}

func TestGradeRejectsBlankAnswer(t *testing.T) {
	srv, question := gradingServer(t, llm.New("http://localhost:1", "model"))
	if code := post(t, srv, "/api/grade", gradeBody(question, "   "), nil); code != http.StatusBadRequest {
		t.Errorf("status = %d, want 400", code)
	}
}

func openSessionID(t *testing.T, srv *httptest.Server) string {
	t.Helper()
	var created struct {
		ID int64 `json:"id"`
	}
	if code := post(t, srv, "/api/sessions", `{"chapterId":1,"mode":"vocab_learn"}`, &created); code != http.StatusCreated {
		t.Fatalf("create session status = %d", code)
	}
	return strconv.FormatInt(created.ID, 10)
}

func TestAttemptInputHandling(t *testing.T) {
	srv, db := newTestServer(t)
	id := openSessionID(t, srv)

	attempt := func(extra string) string {
		return `{"sessionId":` + id + `,"itemType":"vocab","itemId":1,"stage":"typed","correct":true,"originalCorrect":true` + extra + `}`
	}

	tests := []struct {
		name string
		body string
		want int
	}{
		{"valid rubric", attempt(`,"rubric":"{\"score\":3}"`), http.StatusCreated},
		{"empty rubric is none", attempt(`,"rubric":""`), http.StatusCreated},
		{"malformed rubric", attempt(`,"rubric":"{score: 3"`), http.StatusBadRequest},
		{"negative elapsed is clamped", attempt(`,"elapsedMs":-50`), http.StatusCreated},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if code := post(t, srv, "/api/attempts", tt.body, nil); code != tt.want {
				t.Errorf("status = %d, want %d", code, tt.want)
			}
		})
	}

	var negative int
	if err := db.QueryRow(`SELECT count(*) FROM attempts WHERE elapsed_ms < 0`).Scan(&negative); err != nil {
		t.Fatal(err)
	}
	if negative != 0 {
		t.Errorf("%d attempts stored a negative elapsed time", negative)
	}
	var emptyRubrics int
	if err := db.QueryRow(`SELECT count(*) FROM attempts WHERE rubric_json = ''`).Scan(&emptyRubrics); err != nil {
		t.Fatal(err)
	}
	if emptyRubrics != 0 {
		t.Errorf("%d attempts stored an empty-string rubric, want NULL", emptyRubrics)
	}
}

// The same answer typed through different IMEs must be the same string in
// history.
func TestAttemptStoresComposedAnswer(t *testing.T) {
	srv, db := newTestServer(t)
	id := openSessionID(t, srv)

	answer, _ := json.Marshal(norm.NFD.String("하나"))
	body := `{"sessionId":` + id + `,"itemType":"vocab","itemId":1,"stage":"typed","correct":true,"originalCorrect":true,"userAnswer":` + string(answer) + `}`
	if code := post(t, srv, "/api/attempts", body, nil); code != http.StatusCreated {
		t.Fatalf("status = %d, want 201", code)
	}
	var stored string
	if err := db.QueryRow(`SELECT user_answer FROM attempts`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	if stored != "하나" {
		t.Errorf("stored %q (%d bytes), want the composed 하나", stored, len(stored))
	}
}

// An oversized body is a limit, not a malformed request: 413, not a 400
// reading "unexpected EOF".
func TestOversizedBodyIs413(t *testing.T) {
	srv, _ := newTestServer(t)
	id := openSessionID(t, srv)

	body := `{"sessionId":` + id + `,"itemType":"vocab","itemId":1,"stage":"typed","correct":true,"originalCorrect":true,"userAnswer":"` +
		strings.Repeat("가", maxBodyBytes/3+10) + `"}`
	var resp map[string]string
	if code := post(t, srv, "/api/attempts", body, &resp); code != http.StatusRequestEntityTooLarge {
		t.Errorf("status = %d, want 413 (error %q)", code, resp["error"])
	}
}

// Unknown /api paths and wrong methods must answer as an API, in JSON, rather
// than falling through to the frontend and returning index.html with a 200.
func TestUnknownAPIRoutes(t *testing.T) {
	srv, _ := newTestServer(t)

	tests := []struct {
		method, path string
		want         int
		allow        string
	}{
		{http.MethodGet, "/api/nope", http.StatusNotFound, ""},
		{http.MethodGet, "/api/chapters/1/nope", http.StatusNotFound, ""},
		{http.MethodPost, "/api/chapters", http.StatusMethodNotAllowed, "GET, HEAD"},
		{http.MethodDelete, "/api/attempts", http.StatusMethodNotAllowed, "POST"},
		{http.MethodGet, "/api/sessions/1/end", http.StatusMethodNotAllowed, "POST"},
		{http.MethodPost, "/api/sessions/1/snapshot", http.StatusMethodNotAllowed, "GET, HEAD, PUT"},
	}
	for _, tt := range tests {
		t.Run(tt.method+" "+tt.path, func(t *testing.T) {
			req, err := http.NewRequest(tt.method, srv.URL+tt.path, nil)
			if err != nil {
				t.Fatal(err)
			}
			resp, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			if resp.StatusCode != tt.want {
				t.Errorf("status = %d, want %d", resp.StatusCode, tt.want)
			}
			if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
				t.Errorf("Content-Type = %q, want JSON", ct)
			}
			if got := resp.Header.Get("Allow"); got != tt.allow {
				t.Errorf("Allow = %q, want %q", got, tt.allow)
			}
		})
	}
}

// The API catch-all must win over the frontend's root handler, which is how
// the binary wires them.
func TestUnknownAPIRouteBeatsTheFrontend(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	mux := New(db, nil, nil).Routes()
	mux.Handle("/", StaticHandler(buildDir(t)))
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)

	code, body, _ := fetch(t, srv, "/api/nope")
	if code != http.StatusNotFound || body == "<html>app</html>" {
		t.Errorf("status %d body %q, want a JSON 404", code, body)
	}
	if code, body, _ := fetch(t, srv, "/dashboard"); code != http.StatusOK || body != "<html>app</html>" {
		t.Errorf("client route: status %d body %q, want the app shell", code, body)
	}
}

type healthBody struct {
	Status    string `json:"status"`
	Grader    bool   `json:"grader"`
	TTS       bool   `json:"tts"`
	Listening bool   `json:"listening"`
}

func TestHealthReportsServices(t *testing.T) {
	ollama, _ := fakeOllama(t)
	sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"status":"ok"}`))
	}))
	t.Cleanup(sidecar.Close)

	prewarmed := t.TempDir()
	if err := os.WriteFile(filepath.Join(prewarmed, "abc.wav"), []byte("RIFF"), 0o644); err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name   string
		grader *llm.Client
		audio  *tts.Cache
		want   healthBody
	}{
		{"nothing configured", nil, nil, healthBody{"ok", false, false, false}},
		{"both up", llm.New(ollama.URL, "model"), tts.New(t.TempDir(), sidecar.URL, ""), healthBody{"ok", true, true, true}},
		{"model not pulled", llm.New(ollama.URL, "other-model"), nil, healthBody{"ok", false, false, false}},
		{"both down", llm.New("http://localhost:1", "model"), tts.New(t.TempDir(), "http://localhost:1", ""), healthBody{"ok", false, false, false}},
		// Prewarmed clips play with the sidecar stopped.
		{"sidecar down, cache warm", nil, tts.New(prewarmed, "http://localhost:1", ""), healthBody{"ok", false, true, true}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			db, err := store.Open(":memory:")
			if err != nil {
				t.Fatal(err)
			}
			defer db.Close()
			srv := httptest.NewServer(New(db, tt.audio, tt.grader).Routes())
			defer srv.Close()

			resp, err := http.Get(srv.URL + "/api/health")
			if err != nil {
				t.Fatal(err)
			}
			defer resp.Body.Close()
			raw, _ := io.ReadAll(resp.Body)

			// The exact key set is the contract the frontend codes against.
			var keys map[string]json.RawMessage
			if err := json.Unmarshal(raw, &keys); err != nil {
				t.Fatalf("decode %s: %v", raw, err)
			}
			if len(keys) != 4 {
				t.Errorf("body %s has %d keys, want status, grader, tts, listening", raw, len(keys))
			}
			var got healthBody
			json.Unmarshal(raw, &got)
			if got != tt.want {
				t.Errorf("health = %+v, want %+v", got, tt.want)
			}
		})
	}
}

// Health is called on page load. A dependency that accepts a connection and
// never answers must not hold it past the checks' bounds, and the result is
// cached so the next call is immediate.
func TestHealthIsBoundedAndCached(t *testing.T) {
	release := make(chan struct{})
	var mu sync.Mutex
	calls := 0
	hung := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		calls++
		mu.Unlock()
		select {
		case <-release:
		case <-r.Context().Done():
		}
	}))
	t.Cleanup(func() { close(release); hung.Close() })

	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	srv := httptest.NewServer(New(db, tts.New(t.TempDir(), hung.URL, ""), llm.New(hung.URL, "model")).Routes())
	t.Cleanup(srv.Close)

	start := time.Now()
	var got healthBody
	if code := get(t, srv, "/api/health", &got); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if took := time.Since(start); took > 3*time.Second {
		t.Errorf("health took %v with hung dependencies, want about 2s at most", took)
	}
	if got != (healthBody{"ok", false, false, false}) {
		t.Errorf("health = %+v, want both services down", got)
	}

	start = time.Now()
	get(t, srv, "/api/health", nil)
	if took := time.Since(start); took > 500*time.Millisecond {
		t.Errorf("second health took %v, want the cached answer", took)
	}
	mu.Lock()
	defer mu.Unlock()
	if calls != 2 {
		t.Errorf("dependencies probed %d times over two health calls, want 2 (one each)", calls)
	}
}

// Passages are spoken too, so the text limit fits one; and decomposed input
// plays the same cached clip as composed.
func TestSpeakLongTextAndNormalization(t *testing.T) {
	var mu sync.Mutex
	var texts []string
	sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Text string `json:"text"`
		}
		json.NewDecoder(r.Body).Decode(&req)
		mu.Lock()
		texts = append(texts, req.Text)
		mu.Unlock()
		w.Write([]byte("RIFF....WAVEfake"))
	}))
	t.Cleanup(sidecar.Close)

	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	srv := httptest.NewServer(New(db, tts.New(t.TempDir(), sidecar.URL, ""), nil).Routes())
	t.Cleanup(srv.Close)

	speak := func(text string) int {
		t.Helper()
		resp, err := http.Get(srv.URL + "/api/tts?text=" + url.QueryEscape(text))
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		io.Copy(io.Discard, resp.Body)
		return resp.StatusCode
	}

	passage := strings.Repeat("저는 학생이에요. ", 40) // ~600 bytes, over the old 500 limit
	if code := speak(passage); code != http.StatusOK {
		t.Errorf("passage-length text: status %d, want 200", code)
	}
	if code := speak(strings.Repeat("가", tts.MaxTextLen)); code != http.StatusBadRequest {
		t.Errorf("text past the limit: status %d, want 400", code)
	}

	if code := speak("한국어"); code != http.StatusOK {
		t.Fatalf("composed: status %d", code)
	}
	if code := speak(norm.NFD.String("한국어")); code != http.StatusOK {
		t.Fatalf("decomposed: status %d", code)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(texts) != 2 {
		t.Errorf("sidecar synthesized %d texts, want 2: decomposed 한국어 should hit the cache", len(texts))
	}
	for _, text := range texts {
		if !norm.NFC.IsNormalString(text) {
			t.Errorf("sidecar was sent non-NFC text %q", text)
		}
	}
}

// Without the sidecar, listening drills are asked only if all of them can be
// heard. One cached word used to be enough, and the rest were silent blanks.
func TestListeningNeedsEveryDrillCached(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	drill := func(s string) seed.Exercise {
		return seed.Exercise{Kind: seed.KindFillBlank, Prompt: "Listen: " + s, Answer: []string{s}, Payload: json.RawMessage(`{"speak":"` + s + `"}`)}
	}
	if err := db.LoadLessons(context.Background(), []seed.Lesson{{
		SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I",
		Vocab:     []seed.Vocab{{Korean: "가다", English: []string{"go"}, POS: "verb"}},
		Exercises: []seed.Exercise{drill("아"), drill("어"), {Kind: seed.KindFillBlank, Prompt: "___", Answer: []string{"가요"}}},
	}}); err != nil {
		t.Fatal(err)
	}
	sidecar := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("RIFF....WAVEfake"))
	}))
	defer sidecar.Close()
	dir := t.TempDir()
	for _, step := range []struct {
		text string
		want bool
	}{{"가다", false}, {"아", false}, {"어", true}} {
		if _, err := tts.New(dir, sidecar.URL, "").Path(context.Background(), step.text); err != nil {
			t.Fatal(err)
		}
		if _, got := New(db, tts.New(dir, "http://localhost:1", ""), nil).audible(context.Background()); got != step.want {
			t.Errorf("after caching %s: %v, want %v", step.text, got, step.want)
		}
	}
}

// A log that cannot be written, as when text is selected in a Windows console,
// must not hold back the reply.
func TestReplyDoesNotWaitForTheLog(t *testing.T) {
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	log.SetOutput(w)
	defer func() {
		r.Close()
		w.Close()
		log.SetOutput(os.Stderr)
	}()
	w.SetWriteDeadline(time.Now().Add(50 * time.Millisecond))
	w.Write(make([]byte, 1<<22)) // fill it
	w.SetWriteDeadline(time.Time{})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		writeError(w, http.StatusBadGateway, "no", errors.New("cause"))
	}))
	client := http.Client{Timeout: 2 * time.Second}
	resp, err := client.Get(srv.URL)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusBadGateway {
		t.Errorf("status %d", resp.StatusCode)
	}
}
