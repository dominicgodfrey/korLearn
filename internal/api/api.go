// Package api serves the HTTP interface over the store.
//
// There is no authentication and no user table: this binds to localhost and
// serves exactly one person. Anything that would need auth is out of scope by
// construction, not forgotten.
package api

import (
	"context"
	"encoding/json"
	"log"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/lexicon"
	"github.com/dominicgodfrey/korLearn/internal/llm"
	"github.com/dominicgodfrey/korLearn/internal/stats"
	"github.com/dominicgodfrey/korLearn/internal/store"
	"github.com/dominicgodfrey/korLearn/internal/tts"
)

type Server struct {
	db *store.DB
	// audio may be nil, in which case the tts endpoint reports 503 rather than
	// the binary refusing to start without a sidecar running.
	audio *tts.Cache
	// grader may be nil for the same reason: no local model is the normal
	// state, and comprehension falls back to self-assessment.
	grader *llm.Client
	stats  *stats.Stats

	// What /api/health reports for each optional service, remembered briefly
	// so a page that polls health does not probe Ollama and the sidecar on
	// every request.
	graderUp  *probe
	sidecarUp *probe
}

// Bounds on the health checks. The frontend calls /api/health on load to
// decide whether to show play buttons and grading, so it must answer quickly
// even when a dependency is wedged: the grader check gets two seconds, the
// audio check one (inside tts.Cache.Status), and they run side by side.
const (
	healthTTL          = 30 * time.Second
	graderCheckTimeout = 2 * time.Second
)

func New(db *store.DB, audio *tts.Cache, grader *llm.Client) *Server {
	s := &Server{db: db, audio: audio, grader: grader, stats: stats.New(db)}
	s.graderUp = newProbe(healthTTL, func(ctx context.Context) bool {
		if grader == nil {
			return false
		}
		ctx, cancel := context.WithTimeout(ctx, graderCheckTimeout)
		defer cancel()
		return grader.Available(ctx) == nil
	})
	s.sidecarUp = newProbe(healthTTL, func(ctx context.Context) bool {
		return audio != nil && audio.Up(ctx)
	})
	return s
}

// audible reports what can be played without the sidecar, from clips already
// made: any at all, which is enough for play buttons to be worth showing, and
// every listening drill. One word cached is not enough for those, since a drill
// with no sound is a blank with no clue and would be scored as a miss.
func (s *Server) audible(ctx context.Context) (some, drills bool) {
	if s.audio == nil || !s.audio.HasAny() {
		return false, false
	}
	texts, err := s.db.ListeningTexts(ctx)
	if err != nil {
		log.Printf("listening drills: %v", err)
		return true, false
	}
	return true, !slices.ContainsFunc(texts, func(t string) bool { return !s.audio.Has(t) })
}

// Routes returns the mux. Patterns use the method-and-wildcard syntax added in
// Go 1.22, so no third-party router is needed.
func (s *Server) Routes() *http.ServeMux {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("GET /api/chapters", s.listChapters)
	mux.HandleFunc("GET /api/chapters/{id}", s.chapterDetail)
	mux.HandleFunc("GET /api/chapters/{id}/vocab", s.chapterVocab)
	mux.HandleFunc("GET /api/chapters/{id}/lexicon", s.chapterLexicon)
	mux.HandleFunc("GET /api/chapters/{id}/grammar", s.chapterGrammar)
	mux.HandleFunc("GET /api/chapters/{id}/exercises", s.chapterExercises)
	mux.HandleFunc("GET /api/chapters/{id}/passages", s.chapterPassages)
	mux.HandleFunc("POST /api/sessions", s.createSession)
	mux.HandleFunc("POST /api/sessions/{id}/end", s.endSession)
	mux.HandleFunc("POST /api/attempts", s.createAttempt)
	mux.HandleFunc("GET /api/sessions/open", s.openSession)
	mux.HandleFunc("PUT /api/sessions/{id}/snapshot", s.putSnapshot)
	mux.HandleFunc("GET /api/sessions/{id}/snapshot", s.getSnapshot)
	mux.HandleFunc("GET /api/tts", s.speak)
	mux.HandleFunc("POST /api/grade", s.grade)
	mux.HandleFunc("GET /api/stats/chapters", s.chapterGrades)
	mux.HandleFunc("GET /api/stats/weak", s.weakItems)
	mux.HandleFunc("GET /api/stats/grammar", s.weakGrammar)
	mux.HandleFunc("GET /api/stats/calendar", s.calendar)
	mux.HandleFunc("GET /api/chapters/{id}/trend", s.chapterTrend)
	mux.HandleFunc("GET /api/skills", s.getSkills)
	mux.HandleFunc("GET /api/skills/{slug}/items", s.skillItems)
	mux.HandleFunc("GET /api/skills/{slug}/history", s.skillHistory)
	mux.HandleFunc("GET /api/practice", s.practice)

	// Everything else under /api is answered here rather than falling
	// through to the frontend's catch-all, which would return index.html with
	// a 200 and leave the client trying to parse HTML as JSON.
	mux.Handle(apiFallbackPattern, apiFallback(mux))
	return mux
}

// health reports the server and its two optional services.
//
// status is always "ok": if this handler runs, the server is up. grader and
// tts say whether written answers can be graded automatically and whether
// play buttons will produce audio, and listening whether every listening drill
// can be heard, so the frontend can hide what will not
// work instead of letting the first click fail. Both are cached for
// healthTTL and probed concurrently, so this answers within about two seconds
// even with a wedged dependency.
func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	var grader, sidecar bool
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); grader = s.graderUp.get(r.Context()) }()
	go func() { defer wg.Done(); sidecar = s.sidecarUp.get(r.Context()) }()
	wg.Wait()

	some, drills := true, true
	if !sidecar {
		some, drills = s.audible(r.Context())
	}

	writeJSON(w, http.StatusOK, healthResponse{Status: "ok", Grader: grader, TTS: some, Listening: drills})
}

type healthResponse struct {
	Status    string `json:"status"`
	Grader    bool   `json:"grader"`
	TTS       bool   `json:"tts"`
	Listening bool   `json:"listening"`
}

// probe caches the result of a liveness check for ttl.
//
// The lock is held across the check, so concurrent callers with a stale
// result wait for one probe instead of each starting their own; the wait is
// bounded by the check's own timeout.
type probe struct {
	ttl   time.Duration
	check func(context.Context) bool

	mu    sync.Mutex
	at    time.Time
	ok    bool
	valid bool
}

func newProbe(ttl time.Duration, check func(context.Context) bool) *probe {
	return &probe{ttl: ttl, check: check}
}

func (p *probe) get(ctx context.Context) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.valid && time.Since(p.at) < p.ttl {
		return p.ok
	}
	// Detached from the request: a client that hangs up mid-probe would
	// otherwise cancel it and cache a false "down" for everyone else.
	p.ok = p.check(context.WithoutCancel(ctx))
	p.at = time.Now()
	p.valid = true
	return p.ok
}

// set records an outcome learned some other way — a grading request that
// just succeeded proves the grader is up without another probe.
func (p *probe) set(ok bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.ok, p.at, p.valid = ok, time.Now(), true
}

// invalidate forgets the cached result, so the next health check probes
// again rather than repeating an answer just shown to be wrong.
func (p *probe) invalidate() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.valid = false
}

const apiFallbackPattern = "/api/"

// apiFallback answers /api requests no route matched: 405 with an Allow
// header when the path exists under another method, 404 otherwise.
//
// ServeMux would produce the 405 by itself, but only when no pattern matches
// at all, and this catch-all matches everything under /api. So the handler
// asks the mux which methods would have matched, the same question ServeMux
// asks internally.
func apiFallback(mux *http.ServeMux) http.Handler {
	methods := []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var allowed []string
		for _, m := range methods {
			if m == r.Method {
				continue
			}
			alt := r.Clone(r.Context())
			alt.Method = m
			if _, pattern := mux.Handler(alt); pattern != "" && pattern != apiFallbackPattern {
				allowed = append(allowed, m)
				if m == http.MethodGet {
					allowed = append(allowed, http.MethodHead)
				}
			}
		}
		if len(allowed) > 0 {
			w.Header().Set("Allow", strings.Join(allowed, ", "))
			writeError(w, http.StatusMethodNotAllowed, "method not allowed", nil)
			return
		}
		writeError(w, http.StatusNotFound, "no such endpoint", nil)
	})
}

func (s *Server) listChapters(w http.ResponseWriter, r *http.Request) {
	chapters, err := s.db.Chapters(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not list lessons", err)
		return
	}
	writeJSON(w, http.StatusOK, chapters)
}

func (s *Server) chapterVocab(w http.ResponseWriter, r *http.Request) {
	chapterContent(s, w, r, "vocab", func(id int64) (any, error) {
		return s.db.ChapterVocab(r.Context(), id)
	})
}

func (s *Server) chapterGrammar(w http.ResponseWriter, r *http.Request) {
	chapterContent(s, w, r, "grammar points", func(id int64) (any, error) {
		return s.db.ChapterGrammar(r.Context(), id)
	})
}

func (s *Server) chapterExercises(w http.ResponseWriter, r *http.Request) {
	chapterContent(s, w, r, "exercises", func(id int64) (any, error) {
		return s.db.ChapterExercises(r.Context(), id)
	})
}

func (s *Server) chapterPassages(w http.ResponseWriter, r *http.Request) {
	chapterContent(s, w, r, "passages", func(id int64) (any, error) {
		return s.db.ChapterPassages(r.Context(), id)
	})
}

// chapterContent is the shape every per-chapter content list shares: parse the
// id, prove the chapter exists, then read.
//
// The existence check is the reason this is not four copies. An unknown chapter
// and a chapter with none of that content both return zero rows, and only one
// of them is a mistake worth reporting — a module that silently renders an
// empty screen for a typo'd id is the bug this prevents.
func chapterContent(s *Server, w http.ResponseWriter, r *http.Request, what string, read func(int64) (any, error)) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "lesson id must be a number", err)
		return
	}

	exists, err := s.db.ChapterExists(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read lesson", err)
		return
	}
	if !exists {
		writeError(w, http.StatusNotFound, "no such lesson", nil)
		return
	}

	items, err := read(id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read "+what, err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

// chapterDetail backs the chapter page: the intro it opens with, what each
// module has to work with, and which modules have been finished.
func (s *Server) chapterDetail(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "lesson id must be a number", err)
		return
	}

	detail, err := s.db.ChapterByID(r.Context(), id)
	if err != nil {
		writeStoreError(w, "could not read lesson", err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

// chapterLexicon returns everything unlocked at this chapter's position: its
// own vocabulary and grammar plus everything from earlier chapters.
//
// This is what keeps a module honest. Multiple-choice distractors and matching
// decoys come from here rather than from the whole vocab table — a distractor
// from lesson 12 teaches lesson 12 — and it is the word list handed to the LLM
// for generated drills and conversation.
func (s *Server) chapterLexicon(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "lesson id must be a number", err)
		return
	}

	set, ok, err := lexicon.LoadForChapter(r.Context(), s.db, id)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read lexicon", err)
		return
	}
	if !ok {
		writeError(w, http.StatusNotFound, "no such lesson", nil)
		return
	}
	writeJSON(w, http.StatusOK, set)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(v); err != nil {
		// The status line is already sent, so this can only be logged.
		log.Printf("write response: %v", err)
	}
}

// writeError sends a short message to the client and the underlying cause to
// the log. The client is the developer here, but the log is where a stack of
// SQL errors belongs.
func writeError(w http.ResponseWriter, status int, msg string, err error) {
	writeJSON(w, status, map[string]string{"error": msg})
	// Not waited for: a Windows console holds up whatever writes to it while text
	// in it is selected, and the reply only leaves once the handler returns.
	if err != nil {
		go log.Printf("%d %s: %v", status, msg, err)
	}
}
