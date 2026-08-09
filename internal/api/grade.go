package api

import (
	"net/http"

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

// grade runs one typed answer past the local model.
//
// A 503 here is the normal state when nobody is running Ollama, and the client
// falls back to self-assessment rather than blocking the session. That is why
// the message says what is missing: it is the only place the user finds out.
func (s *Server) grade(w http.ResponseWriter, r *http.Request) {
	if s.grader == nil {
		writeError(w, http.StatusServiceUnavailable, "grading is not configured", nil)
		return
	}

	var req gradeRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if req.Answer == "" {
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
		// Particles and counters never stand alone as a claim, so they are
		// left out of the dropped-claim check.
		if word.POS != "particle" && word.POS != "counter" {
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
		writeError(w, http.StatusServiceUnavailable, "the grader is not available: "+err.Error(), err)
		return
	}
	writeJSON(w, http.StatusOK, rubric)
}
