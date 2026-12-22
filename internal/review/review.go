// Package review works out which words are due back, and when.
//
// Like the skill model it is a pure function of the attempts table. Nothing is
// stored, so a schedule can never drift from the answers behind it, and
// changing the rule below reschedules everything already studied.
//
// The rule, in full:
//
//   - A word enters review the first time it is typed right, on any try. It is
//     due the next day.
//   - After that only the first try at each step of a session counts, as it does
//     for every other figure in the app.
//   - Typed right on the day it is due or later, it moves up a level and rests
//     longer: 1, 3, 7, 16, then 35 days.
//   - Typed right before it is due, nothing changes. An hour after the last time
//     it shows that you remember an hour, however often you do it.
//   - Missed in any way, "I don't know" included, it starts again from the
//     bottom, due the day after the miss.
//
// Recognizing a word, on a card or among four choices, never moves it up: it is
// much easier than producing it, and would push a word you cannot write a month
// away. Failing to recognize it is a miss like any other, since a word you
// cannot recognize you cannot produce either. A miss before a word is in review
// changes nothing, because it is still being learned in its lesson.
//
// A miss goes all the way back rather than down one level. It is the simpler
// rule to explain, and climbing back costs three short answers in eleven days.
//
// An override counts as right, as it does in a score.
package review

import (
	"slices"
	"time"
)

// intervals is how many days a word rests at each level.
var intervals = [...]int{1, 3, 7, 16, 35}

// Try is the slice of an attempts row the schedule reads.
type Try struct {
	Word int64
	// Typed is whether the word had to be produced rather than recognized.
	Typed bool
	// First is whether it was the first try at that step in its session.
	First   bool
	Correct bool
	At      time.Time
}

// Word is one word in review.
type Word struct {
	ID int64
	// Level is how many times in a row it has come back and been known, from
	// 0 up to the last interval.
	Level int
	// Due is the local day it is due, as a Day.
	Due time.Time
}

// Day is the calendar day t falls on in loc, written as midnight UTC so that
// adding days to it never meets a clock change. "Tomorrow" is a local idea:
// evening study in New York is already the next day in UTC, and counting there
// would bring a word back within the hour.
func Day(t time.Time, loc *time.Location) time.Time {
	y, m, d := t.In(loc).Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// Schedule returns every word in review, the longest overdue first and then the
// least known. Tries must come oldest first.
func Schedule(tries []Try, loc *time.Location) []Word {
	words := map[int64]*Word{}
	for _, t := range tries {
		day := Day(t.At, loc)
		w := words[t.Word]
		if w == nil {
			if t.Typed && t.Correct {
				w = &Word{ID: t.Word}
				words[t.Word] = w
				w.rest(day)
			}
			continue
		}
		switch {
		case !t.First:
		case !t.Correct:
			w.Level = 0
			w.rest(day)
		case t.Typed && !day.Before(w.Due):
			w.Level = min(w.Level+1, len(intervals)-1)
			w.rest(day)
		}
	}

	out := make([]Word, 0, len(words))
	for _, w := range words {
		out = append(out, *w)
	}
	slices.SortFunc(out, func(a, b Word) int {
		if d := a.Due.Compare(b.Due); d != 0 {
			return d
		}
		if d := a.Level - b.Level; d != 0 {
			return d
		}
		return int(a.ID - b.ID)
	})
	return out
}

func (w *Word) rest(from time.Time) {
	w.Due = from.AddDate(0, 0, intervals[w.Level])
}

// Due splits a schedule at today: the words due by then, and the rest.
func Due(schedule []Word, today time.Time) (due, later []Word) {
	n := 0
	for n < len(schedule) && !schedule[n].Due.After(today) {
		n++
	}
	return schedule[:n], schedule[n:]
}
