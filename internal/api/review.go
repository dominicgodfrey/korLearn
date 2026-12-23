package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/review"
	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

// reviewMax is the most one review asks. After a week away more may be
// due than anyone would sit through; the most overdue come first, and the rest
// are still due afterwards.
const reviewMax = 20

// Today is what the first screen is built from. The next step of a lesson is
// not in it: which steps there are to take is the client's to say, since it is
// the one with the screens. It works that out from LessonID and the progress on
// each lesson, in lesson.ts.
type Today struct {
	// Due is how many words and patterns are due, and Review how many of them the
	// next review will ask.
	Due    int `json:"due"`
	Review int `json:"review"`
	// DuePatterns is how many of those due are patterns.
	DuePatterns int `json:"duePatterns"`
	// NextDue is the first day after today that anything is due, as a local
	// YYYY-MM-DD. Null when none is waiting.
	NextDue *string `json:"nextDue"`
	// LessonID is the lesson most recently studied, null before the first.
	LessonID *int64 `json:"lessonId"`
	// ReviewedAt is when a review was last finished, null before the first. When
	// each step was is on the lessons, so the client can tell that enough has
	// been done today.
	ReviewedAt *string `json:"reviewedAt"`
}

// schedule splits what is in review into what is due today, in the order a review
// takes it, and what is resting.
func (s *Server) schedule(ctx context.Context) (due, later []review.Entry, err error) {
	tries, err := s.db.ReviewTries(ctx)
	if err != nil {
		return nil, nil, err
	}
	due, later = review.Due(review.Schedule(tries, time.Local), review.Day(time.Now(), time.Local))
	return review.Mix(due), later, nil
}

func (s *Server) today(w http.ResponseWriter, r *http.Request) {
	due, later, err := s.schedule(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not work out what is due", err)
		return
	}
	out := Today{Due: len(due), Review: min(len(due), reviewMax)}
	for _, e := range due {
		if e.Item.IsPattern() {
			out.DuePatterns++
		}
	}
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

// reviewQuestions returns what the next review asks. ?words=1,2&exercises=3 asks
// for those instead, due or not: a review picked up part way has answered some of
// its questions already, and what they are about is not due any more.
func (s *Server) reviewQuestions(w http.ResponseWriter, r *http.Request) {
	var refs []skills.ItemRef
	for _, asked := range []struct{ param, itemType string }{
		{"words", store.ItemVocab}, {"exercises", store.ItemExercise},
	} {
		list := r.URL.Query().Get(asked.param)
		if list == "" {
			continue
		}
		for _, v := range strings.Split(list, ",") {
			id, err := strconv.ParseInt(v, 10, 64)
			if err != nil {
				writeError(w, http.StatusBadRequest, asked.param+" must be numbers separated by commas", nil)
				return
			}
			refs = append(refs, skills.ItemRef{Type: asked.itemType, ID: id})
		}
	}

	var questions []store.ReviewQuestion
	var err error
	if refs != nil {
		questions, err = s.db.ReviewItems(r.Context(), refs)
	} else {
		var due []review.Entry
		if due, _, err = s.schedule(r.Context()); err != nil {
			writeError(w, http.StatusInternalServerError, "could not work out what is due", err)
			return
		}
		items := make([]review.Item, 0, reviewMax)
		for _, e := range due[:min(len(due), reviewMax)] {
			items = append(items, e.Item)
		}
		questions, err = s.db.ReviewQuestions(r.Context(), items)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read what to review", err)
		return
	}
	writeJSON(w, http.StatusOK, questions)
}
