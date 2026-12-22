package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"golang.org/x/text/unicode/norm"

	"github.com/dominicgodfrey/korLearn/internal/store"
)

type createSessionRequest struct {
	// ChapterID is null for comprehensive quizzes spanning the curriculum.
	ChapterID *int64 `json:"chapterId"`
	Mode      string `json:"mode"`
	// Skill is what a practice session was asked for, empty otherwise.
	Skill string `json:"skill"`
}

func (s *Server) createSession(w http.ResponseWriter, r *http.Request) {
	var req createSessionRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	if !store.ValidMode(req.Mode) {
		writeError(w, http.StatusBadRequest,
			"mode must be one of "+strings.Join(store.StudyModes, ", ")+", "+store.ModeReview+" or "+store.ModeSkillPractice, nil)
		return
	}

	practice := req.Mode == store.ModeSkillPractice && req.ChapterID == nil
	if req.Skill != "" && !practice {
		writeError(w, http.StatusBadRequest, "only skill practice is for a skill", nil)
		return
	}

	var id int64
	var err error
	if practice {
		id, err = s.db.CreatePracticeSession(r.Context(), req.Skill)
	} else {
		id, err = s.db.CreateSession(r.Context(), req.ChapterID, req.Mode)
	}
	if err != nil {
		writeStoreError(w, "could not create session", err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]int64{"id": id})
}

func (s *Server) createAttempt(w http.ResponseWriter, r *http.Request) {
	var a store.Attempt
	if !decodeJSON(w, r, &a) {
		return
	}
	if !store.ValidItemType(a.ItemType) {
		writeError(w, http.StatusBadRequest, "itemType must be vocab, exercise, passage_question, or grammar_point", nil)
		return
	}
	if !store.ValidStage(a.Stage) {
		writeError(w, http.StatusBadRequest, "stage must be flip, mc, tiles, typed, or spoken", nil)
		return
	}
	// The rubric is stored verbatim and parsed by the dashboard later, so a
	// malformed one would fail far from here. An empty string is the same as
	// none: the client has nothing to attach.
	if a.Rubric != nil && *a.Rubric == "" {
		a.Rubric = nil
	}
	if a.Rubric != nil && !json.Valid([]byte(*a.Rubric)) {
		writeError(w, http.StatusBadRequest, "rubric must be valid JSON", nil)
		return
	}
	// A negative duration is a clock that stepped backwards mid-answer, not a
	// fast answer; zero is the honest record of "unknown".
	if a.ElapsedMS < 0 {
		a.ElapsedMS = 0
	}
	// Stored in composed form, so the same answer typed through different
	// IMEs is the same string when history is read back or compared.
	a.UserAnswer = norm.NFC.String(a.UserAnswer)

	id, err := s.db.RecordAttempt(r.Context(), a)
	if err != nil {
		writeStoreError(w, "could not record attempt", err)
		return
	}
	writeJSON(w, http.StatusCreated, map[string]int64{"id": id})
}

func (s *Server) endSession(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "session id must be a number", err)
		return
	}

	result, err := s.db.EndSession(r.Context(), id)
	if err != nil {
		writeStoreError(w, "could not end session", err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

// maxBodyBytes bounds a JSON request body. Every body here is an answer with the
// place it leaves the run at, or a small command; a megabyte is far past any of
// them.
const maxBodyBytes = 1 << 20

// decodeJSON reads a request body strictly, reporting whether it succeeded.
// Unknown fields are rejected: a renamed field on the client would otherwise
// arrive as a zero value and be recorded as a real answer.
//
// An oversized body is 413, not 400. A plain LimitReader would cut it off and
// surface as "unexpected EOF", which reads like a client bug rather than a
// limit.
func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			writeError(w, http.StatusRequestEntityTooLarge, "request body is too large", nil)
			return false
		}
		writeError(w, http.StatusBadRequest, "invalid request body: "+err.Error(), nil)
		return false
	}
	return true
}

// writeStoreError maps the store's sentinel errors onto status codes so each
// handler does not have to.
func writeStoreError(w http.ResponseWriter, msg string, err error) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		writeError(w, http.StatusNotFound, err.Error(), nil)
	case errors.Is(err, store.ErrSessionClosed):
		// The session is finished and its score published; appending to it now
		// would silently invalidate that number.
		writeError(w, http.StatusConflict, err.Error(), nil)
	default:
		writeError(w, http.StatusInternalServerError, msg, err)
	}
}
