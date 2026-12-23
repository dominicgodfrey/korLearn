// Package review works out which words and patterns are due back, and when.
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
// A pattern goes by the same rule with two differences. It enters the first time
// one of its exercises is answered in its lesson, right or wrong: the lesson has
// taught it, and one that was missed is the one that most needs to come back.
// And any right answer about it moves it up, since a review asks whatever its
// lesson has for it, and for some that is only a matching exercise.
//
// A miss goes all the way back rather than down one level. It is the simpler
// rule to explain, and climbing back costs three short answers in eleven days.
//
// An override counts as right, as it does in a score.
package review

import (
	"cmp"
	"slices"
	"time"
)

// intervals is how many days a word rests at each level.
var intervals = [...]int{1, 3, 7, 16, 35}

// Kind is what an Item is.
type Kind string

const (
	Word Kind = "word"
	// Point is a pattern: a grammar point of a lesson.
	Point Kind = "point"
	// Skill is a pattern too, known by its skill, where its exercises are of no
	// one grammar point.
	Skill Kind = "skill"
)

// Item names one thing that comes back.
type Item struct {
	Kind Kind
	ID   int64
}

// IsPattern tells the patterns from the words.
func (i Item) IsPattern() bool { return i.Kind != Word }

// Try is the slice of an attempts row the schedule reads.
type Try struct {
	Item Item
	// Typed is whether the answer had to be produced rather than recognized.
	Typed bool
	// InLesson is whether it was asked as a step of a lesson.
	InLesson bool
	// First is whether it was the first try at that step in its session.
	First   bool
	Correct bool
	At      time.Time
}

// enters is whether a try puts its item in review.
func (t Try) enters() bool {
	if t.Item.IsPattern() {
		return t.InLesson
	}
	return t.Typed && t.Correct
}

// lifts is whether a right answer shows enough to rest the item longer.
func (t Try) lifts() bool { return t.Typed || t.Item.IsPattern() }

// Entry is one word or pattern in review.
type Entry struct {
	Item Item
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

// Schedule returns everything in review, the longest overdue first and then the
// least known. Tries must come oldest first.
func Schedule(tries []Try, loc *time.Location) []Entry {
	entries := map[Item]*Entry{}
	for _, t := range tries {
		day := Day(t.At, loc)
		e := entries[t.Item]
		switch {
		case e == nil:
			if t.enters() {
				e = &Entry{Item: t.Item}
				entries[t.Item] = e
				e.rest(day)
			}
		case !t.First:
		case !t.Correct:
			e.Level = 0
			e.rest(day)
		case t.lifts() && !day.Before(e.Due):
			e.Level = min(e.Level+1, len(intervals)-1)
			e.rest(day)
		}
	}

	out := make([]Entry, 0, len(entries))
	for _, e := range entries {
		out = append(out, *e)
	}
	slices.SortFunc(out, func(a, b Entry) int {
		return cmp.Or(
			a.Due.Compare(b.Due),
			cmp.Compare(a.Level, b.Level),
			cmp.Compare(a.Item.Kind, b.Item.Kind),
			cmp.Compare(a.Item.ID, b.Item.ID),
		)
	})
	return out
}

func (e *Entry) rest(from time.Time) {
	e.Due = from.AddDate(0, 0, intervals[e.Level])
}

// Due splits a schedule at today: what is due by then, and the rest.
func Due(schedule []Entry, today time.Time) (due, later []Entry) {
	n := 0
	for n < len(schedule) && !schedule[n].Due.After(today) {
		n++
	}
	return schedule[:n], schedule[n:]
}

// wordsPerPattern is how many words come before each pattern in a review.
const wordsPerPattern = 3

// Mix puts what is due in the order a review takes it, however few of them it
// asks: one pattern after every three words, each kind the longest overdue
// first. A pattern is a whole sentence to write, so a run of them would make a
// long review, and a lesson's words, due the same day, would otherwise keep its
// patterns waiting. Once one kind runs out the rest are the other.
func Mix(due []Entry) []Entry {
	var words, patterns []Entry
	for _, e := range due {
		if e.Item.IsPattern() {
			patterns = append(patterns, e)
		} else {
			words = append(words, e)
		}
	}
	out := make([]Entry, 0, len(due))
	for len(words) > 0 || len(patterns) > 0 {
		n := min(wordsPerPattern, len(words))
		out, words = append(out, words[:n]...), words[n:]
		n = min(1, len(patterns))
		out, patterns = append(out, patterns[:n]...), patterns[n:]
	}
	return out
}
