package review

import (
	"testing"
	"time"
)

var newYork = func() *time.Location {
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		panic(err)
	}
	return loc
}()

// at reads a local New York time on a day of March 2026. Clocks there went
// forward on the 8th.
func at(day, hour, minute int) time.Time {
	return time.Date(2026, time.March, day, hour, minute, 0, 0, newYork)
}

func typed(correct bool, t time.Time) Try {
	return Try{Item: Item{Word, 1}, Typed: true, First: true, Correct: correct, At: t}
}

func seen(correct bool, t time.Time) Try {
	return Try{Item: Item{Word, 1}, First: true, Correct: correct, At: t}
}

// asked is a try at a pattern in its lesson, and practiced one outside it.
func asked(correct bool, t time.Time) Try {
	return Try{Item: Item{Point, 1}, InLesson: true, First: true, Correct: correct, At: t}
}

func practiced(correct bool, t time.Time) Try {
	return Try{Item: Item{Point, 1}, First: true, Correct: correct, At: t}
}

func again(try Try) Try {
	try.First = false
	return try
}

func TestSchedule(t *testing.T) {
	const right, wrong = true, false
	noon := func(day int) time.Time { return at(day, 12, 0) }
	cases := []struct {
		name  string
		tries []Try
		// due is the day in March, 0 for what is not in review.
		due, level int
	}{
		{"typed right, back the next day", []Try{typed(right, noon(1))}, 2, 0},
		{"typed right on a second try enters too", []Try{typed(wrong, noon(1)), again(typed(right, noon(1)))}, 2, 0},
		{"only recognized", []Try{seen(right, noon(1)), seen(right, noon(5))}, 0, 0},
		{"never right", []Try{seen(right, noon(1)), typed(wrong, noon(1))}, 0, 0},

		{"known when due, rests three days", []Try{typed(right, noon(1)), typed(right, noon(2))}, 5, 1},
		{"then seven", []Try{typed(right, noon(1)), typed(right, noon(2)), typed(right, noon(5))}, 12, 2},
		{"the next rest runs from the day it was answered, not the day it was due",
			[]Try{typed(right, noon(1)), typed(right, noon(10))}, 13, 1},

		{"cramming the same day changes nothing",
			[]Try{typed(right, noon(1)), typed(right, at(1, 13, 0)), typed(right, at(1, 23, 59))}, 2, 0},
		{"nor does being early", []Try{typed(right, noon(1)), typed(right, noon(2)), typed(right, noon(4))}, 5, 1},
		{"twice on the due day moves up once",
			[]Try{typed(right, noon(1)), typed(right, noon(2)), typed(right, at(2, 13, 0))}, 5, 1},

		{"a miss starts again", []Try{typed(right, noon(1)), typed(right, noon(2)), typed(wrong, noon(5))}, 6, 0},
		{"typing it right straight after does not undo the miss",
			[]Try{typed(right, noon(1)), typed(wrong, noon(2)), again(typed(right, noon(2)))}, 3, 0},
		{"a miss before it is due counts", []Try{typed(right, noon(1)), typed(right, noon(2)), typed(wrong, noon(3))}, 4, 0},
		{"a second try missed does not", []Try{typed(right, noon(1)), typed(right, noon(2)), again(typed(wrong, noon(2)))}, 5, 1},

		{"recognized when due is not known", []Try{typed(right, noon(1)), seen(right, noon(2))}, 2, 0},
		{"not recognized is missed", []Try{typed(right, noon(1)), typed(right, noon(2)), seen(wrong, noon(3))}, 4, 0},
		{"missed on a card and then typed the same day is still missed",
			[]Try{typed(right, noon(1)), seen(wrong, noon(2)), typed(right, noon(2))}, 3, 0},

		{"a pattern got right in its lesson, back the next day", []Try{asked(right, noon(1))}, 2, 0},
		{"and so is one that was missed", []Try{asked(wrong, noon(1))}, 2, 0},
		{"one not met in its lesson yet is not in review", []Try{practiced(right, noon(1)), practiced(wrong, noon(2))}, 0, 0},
		{"a lesson's other exercises on it change nothing",
			[]Try{asked(right, noon(1)), asked(right, noon(1)), asked(wrong, noon(1)), again(asked(right, noon(1)))}, 2, 0},
		{"a pattern right when due rests longer, though it was only recognized",
			[]Try{asked(right, noon(1)), practiced(right, noon(2)), practiced(right, noon(5))}, 12, 2},
		{"right before it is due, nothing changes", []Try{asked(wrong, noon(1)), practiced(right, noon(1))}, 2, 0},
		{"a pattern missed starts again",
			[]Try{asked(right, noon(1)), practiced(right, noon(2)), practiced(wrong, noon(3)), again(practiced(right, noon(3)))}, 4, 0},

		{"a late night belongs to its own day", []Try{typed(right, at(1, 23, 50))}, 2, 0},
		{"after midnight is the next day", []Try{typed(right, at(1, 23, 50)), typed(right, at(2, 0, 10))}, 5, 1},
		{"a short day is still a day", []Try{typed(right, at(7, 23, 30)), typed(right, at(8, 23, 30))}, 11, 1},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := Schedule(c.tries, newYork)
			if c.due == 0 {
				if len(got) != 0 {
					t.Fatalf("in review: %+v", got)
				}
				return
			}
			if len(got) != 1 {
				t.Fatalf("schedule = %+v, want one", got)
			}
			want := time.Date(2026, time.March, c.due, 0, 0, 0, 0, time.UTC)
			if !got[0].Due.Equal(want) || got[0].Level != c.level {
				t.Errorf("due %s at level %d, want %s at level %d",
					got[0].Due.Format(time.DateOnly), got[0].Level, want.Format(time.DateOnly), c.level)
			}
		})
	}
}

// Known every time it comes back, a word is asked after 1, 3, 7, 16 and 35
// days, and every 35 from then on.
func TestIntervals(t *testing.T) {
	day := at(1, 12, 0)
	tries := []Try{typed(true, day)}
	for i, want := range []int{1, 3, 7, 16, 35, 35} {
		due := Schedule(tries, newYork)[0].Due
		if got := int(due.Sub(Day(day, newYork)).Hours() / 24); got != want {
			t.Fatalf("rest %d is %d days, want %d", i+1, got, want)
		}
		day = day.AddDate(0, 0, want)
		tries = append(tries, typed(true, day))
	}
}

// The same moment is a different day in Seoul, and so is the day a word is due.
func TestDaysAreLocal(t *testing.T) {
	tries := []Try{typed(true, at(1, 20, 0))}
	if got := Schedule(tries, newYork)[0].Due.Day(); got != 2 {
		t.Errorf("due on the %d in New York, want the 2nd", got)
	}
	if got := Schedule(tries, time.FixedZone("KST", 9*60*60))[0].Due.Day(); got != 3 {
		t.Errorf("due on the %d in Seoul, want the 3rd", got)
	}
}

func TestOrderAndDue(t *testing.T) {
	word := func(id int64, day int) Try {
		return Try{Item: Item{Word, id}, Typed: true, First: true, Correct: true, At: at(day, 12, 0)}
	}
	// 3 is longest overdue. 4 and 1 are due the same day, 4 for the first time.
	schedule := Schedule([]Try{word(3, 1), word(1, 1), word(1, 2), word(4, 4), word(2, 5)}, newYork)
	var ids []int64
	for _, w := range schedule {
		ids = append(ids, w.Item.ID)
	}
	if len(ids) != 4 || ids[0] != 3 || ids[1] != 4 || ids[2] != 1 || ids[3] != 2 {
		t.Fatalf("order = %v, want [3 4 1 2]", ids)
	}
	due, later := Due(schedule, Day(at(5, 1, 0), newYork))
	if len(due) != 3 || len(later) != 1 || later[0].Item.ID != 2 {
		t.Errorf("due = %+v, later = %+v", due, later)
	}
}

// A word and a pattern of the same id are two things.
func TestKindsAreKeptApart(t *testing.T) {
	got := Schedule([]Try{typed(true, at(1, 12, 0)), asked(false, at(1, 12, 0))}, newYork)
	if len(got) != 2 || got[0].Item != (Item{Point, 1}) || got[1].Item != (Item{Word, 1}) {
		t.Errorf("schedule = %+v", got)
	}
}

func TestMix(t *testing.T) {
	// w and p number the words and patterns, the longest overdue first.
	due := func(kinds string) (out []Entry) {
		n := map[rune]int64{}
		for _, k := range kinds {
			n[k]++
			out = append(out, Entry{Item: Item{map[rune]Kind{'w': Word, 'p': Point, 's': Skill}[k], n[k]}})
		}
		return out
	}
	for _, c := range []struct{ due, want string }{
		{"", ""},
		{"www", "www"},
		{"ppp", "ppp"},
		{"ppwwwwwww", "wwwpwwwpw"},
		{"wwwwwwwwpps", "wwwpwwwpwws"},
		{"wpppp", "wpppp"},
	} {
		got := ""
		last := map[Kind]int64{}
		for _, e := range Mix(due(c.due)) {
			if e.Item.ID <= last[e.Item.Kind] {
				t.Errorf("%s: %+v is out of its order", c.due, e.Item)
			}
			last[e.Item.Kind] = e.Item.ID
			got += string(e.Item.Kind[0])
			if e.Item.Kind == Skill {
				got = got[:len(got)-1] + "s"
			}
		}
		if got != c.want {
			t.Errorf("Mix(%s) = %s, want %s", c.due, got, c.want)
		}
	}
}
