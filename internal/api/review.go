package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/review"
)

// reviewMax is the most words one review asks. After a week away more may be
// due than anyone would sit through; the most overdue come first, and the rest
// are still due afterwards.
const reviewMax = 20

// Today is what the first screen is built from. The next step of a lesson is
// not in it: which steps there are to take is the client's to say, since it is
// the one with the screens. It works that out from LessonID and the progress on
// each lesson, in lesson.ts.
type Today struct {
	// Due is how many words are due, and Review how many of them the next
	// review will ask.
	Due    int `json:"due"`
	Review int `json:"review"`
	// NextDue is the first day after today that a word is due, as a local
	// YYYY-MM-DD. Null when none is waiting.
	NextDue *string `json:"nextDue"`
	// LessonID is the lesson most recently studied, null before the first.
	LessonID *int64 `json:"lessonId"`
	// ReviewedAt is when a review was last finished, null before the first. When
	// each step was is on the lessons, so the client can tell that enough has
	// been done today.
	ReviewedAt *string `json:"reviewedAt"`
}

// schedule splits the words in review into those due today and those resting.
func (s *Server) schedule(ctx context.Context) (due, later []review.Word, err error) {
	tries, err := s.db.WordTries(ctx)
	if err != nil {
		return nil, nil, err
	}
	due, later = review.Due(review.Schedule(tries, time.Local), review.Day(time.Now(), time.Local))
	return due, later, nil
}

func (s *Server) today(w http.ResponseWriter, r *http.Request) {
	due, later, err := s.schedule(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not work out what is due", err)
		return
	}
	out := Today{Due: len(due), Review: min(len(due), reviewMax)}
	if len(later) > 0 {
		day := later[0].Due.Format(time.DateOnly)
		out.NextDue = &day
	}
	if out.LessonID, err = s.db.LastChapter(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "could not read what was studied last", err)
		return
	}
	if out.ReviewedAt, err = s.db.LastReview(r.Context()); err != nil {
		writeError(w, http.StatusInternalServerError, "could not read what was reviewed last", err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// reviewWords returns the words to review, the most overdue first. ?words=1,2,3
// asks for those instead, due or not: a review picked up part way has answered
// some of its words already, and they are not due any more.
func (s *Server) reviewWords(w http.ResponseWriter, r *http.Request) {
	var ids []int64
	if list := r.URL.Query().Get("words"); list != "" {
		for _, v := range strings.Split(list, ",") {
			id, err := strconv.ParseInt(v, 10, 64)
			if err != nil {
				writeError(w, http.StatusBadRequest, "words must be numbers separated by commas", nil)
				return
			}
			ids = append(ids, id)
		}
	} else {
		due, _, err := s.schedule(r.Context())
		if err != nil {
			writeError(w, http.StatusInternalServerError, "could not work out what is due", err)
			return
		}
		for _, word := range due[:min(len(due), reviewMax)] {
			ids = append(ids, word.ID)
		}
	}
	words, err := s.db.Words(r.Context(), ids)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read words", err)
		return
	}
	writeJSON(w, http.StatusOK, words)
}
