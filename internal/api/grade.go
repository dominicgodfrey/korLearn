package api

import (
	"net/http"
	"strings"

	"golang.org/x/text/unicode/norm"

	"github.com/dominicgodfrey/korLearn/internal/lexicon"
	"github.com/dominicgodfrey/korLearn/internal/llm"
)

type gradeRequest struct {
	// QuestionID is a passage_questions row. The question, its reference
	// answer and the passage are read from the database rather than accepted
	// from the client, so the marking scheme is not something the browser can
	// rewrite on its way in.
	QuestionID int64  `json:"questionId"`
	Answer     string `json:"answer"`
}

// gradingOffline is the whole of what the client is told when grading cannot
// run. It is shown to the learner as-is, so it says what happened in their
// terms; the cause (a dial error, a model not pulled) goes to the log, where
// the person who can fix it looks.
const gradingOffline = "Automatic grading is offline right now."

// grade runs one typed answer past the local model.
//
// A 503 here is the normal state when nobody is running Ollama, and the client
// falls back to self-assessment rather than blocking the session.
func (s *Server) grade(w http.ResponseWriter, r *http.Request) {
	if s.grader == nil {
		writeError(w, http.StatusServiceUnavailable, gradingOffline, nil)
		return
	}

	var req gradeRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	// Composed form, so the grader's token checks and the lexicon (authored
	// in NFC) agree on what a syllable is. Decomposed jamo from some IMEs
	// look identical on screen and would otherwise read as unknown words.
	req.Answer = norm.NFC.String(req.Answer)
	if strings.TrimSpace(req.Answer) == "" {
		writeError(w, http.StatusBadRequest, "answer is required", nil)
		return
	}

	gc, err := s.db.GradingContext(r.Context(), req.QuestionID)
	if err != nil {
		writeStoreError(w, "could not read the question", err)
		return
	}

	// The same unlocked set every other module is scoped to, so a correction
	// cannot teach a word from a chapter the learner has not reached.
	set, err := lexicon.Load(r.Context(), s.db, gc.Position)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read lexicon", err)
		return
	}
	words := make([]string, 0, len(set.Words))
	content := make([]string, 0, len(set.Words))
	for _, word := range set.Words {
		words = append(words, word.Korean)
		// Particles, counters and the copula never stand alone as a claim, so
		// they are left out of the dropped-claim check. 이다 corrected to
		// 이에요 is a change of ending, not of what was said. 네 and 아니요 have
		// a check of their own, and a correction may leave them out.
		switch word.POS {
		case "particle", "counter", "copula", "interjection":
		default:
			content = append(content, word.Korean)
		}
	}

	rubric, err := s.grader.Grade(r.Context(), llm.Request{
		Passage:      gc.Passage,
		Question:     gc.Question,
		Reference:    gc.Reference,
		Answer:       req.Answer,
		Lexicon:      words,
		ContentWords: content,
	})
	if err != nil {
		// The grader being unreachable or unusable is not the user's mistake
		// and must not read like one; 503 is what the client falls back on.
		// The cause is logged once, by writeError, and not sent.
		s.graderUp.invalidate()
		writeError(w, http.StatusServiceUnavailable, gradingOffline, err)
		return
	}
	// An answer with no Hangul is settled without calling the model, so it
	// proves nothing about whether the model is reachable.
	if len(lexicon.Tokens(req.Answer)) > 0 {
		s.graderUp.set(true)
	}
	writeJSON(w, http.StatusOK, rubric)
}
