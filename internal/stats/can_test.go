package stats

import (
	"context"
	"slices"
	"testing"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

// noon on the day these tests call today.
var noon = time.Date(2026, 3, 11, 12, 0, 0, 0, time.UTC)

// canFixture is a lesson with two words, a pattern and a listening drill, all
// tagged, with days counted in UTC.
func canFixture(t *testing.T) *fixture {
	t.Helper()
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion, Book: "Fixture Book", LessonNo: 1, Position: 1, Title: "Fixture",
		Vocab: []seed.Vocab{
			{Korean: "학생", English: []string{"student"}, POS: "noun"},
			{Korean: "이름", English: []string{"name"}, POS: "noun"},
			{Korean: "안녕하다", English: []string{"to be well"}, POS: "adjective", Say: &seed.Say{Korean: "안녕하세요.", English: "Hello."}},
		},
		GrammarPoints: []seed.GrammarPoint{{ID: "do", Title: "N도 (point)"}},
		Exercises: []seed.Exercise{
			{Kind: seed.KindFillBlank, GrammarPoint: "do", Skills: []string{"do"}, Prompt: "저___", Answer: []string{"도"}},
			{Kind: seed.KindFillBlank, Skills: []string{"vowels"}, Prompt: "Listen", Answer: []string{"오이"},
				Payload: []byte(`{"speak":"오이"}`)},
		},
	}
	g, err := skills.Resolve([]seed.Lesson{l}, []skills.Skill{
		{ID: "vowels", Kind: skills.KindScript, Title: "Basic vowels", Book: l.Book, Lesson: 1},
		{ID: "do", Kind: skills.KindGrammar, Title: "N도", Book: l.Book, Lesson: 1},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	if err := db.LoadSkills(ctx, g); err != nil {
		t.Fatal(err)
	}
	s := New(db)
	s.loc = time.UTC
	return &fixture{db: db, stats: s, t: t}
}

// try records one first try, in a session of its own, some days before noon.
// It goes in as a row so a stage the store does not take yet can be used.
func (f *fixture) try(kind, stage string, id int, right bool, daysAgo int) {
	f.t.Helper()
	at := noon.AddDate(0, 0, -daysAgo).Format("2006-01-02T15:04:05.000Z")
	if _, err := f.db.Exec(`INSERT INTO sessions (mode, started_at) VALUES ('review', ?)`, at); err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.db.Exec(`
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, created_at)
		VALUES ((SELECT MAX(id) FROM sessions), ?, ?, ?, ?, ?, ?)`, kind, id, stage, right, right, at); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) can() Can {
	f.t.Helper()
	c, err := f.stats.Can(context.Background(), noon)
	if err != nil {
		f.t.Fatal(err)
	}
	return c
}

// said writes a list as its texts, a new one with a star.
func said(items []CanItem) []string {
	out := []string{}
	for _, it := range items {
		if it.New {
			out = append(out, it.Text+"*")
		} else {
			out = append(out, it.Text)
		}
	}
	return out
}

func wantList(t *testing.T, name string, items []CanItem, want ...string) {
	t.Helper()
	if items == nil {
		t.Errorf("%s is nil, want a list", name)
	}
	if got := said(items); !slices.Equal(got, want) {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func TestCanIsEmptyBeforeAnyPractice(t *testing.T) {
	c := canFixture(t).can()
	for name, items := range map[string][]CanItem{"read": c.Read, "write": c.Write, "say": c.Say, "hear": c.Hear} {
		wantList(t, name, items)
	}
}

func TestCanFollowsTheLatestFirstTry(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "mc", 1, true, 3)
	f.try("vocab", "typed", 1, false, 3)
	f.try("vocab", "mc", 2, true, 0)
	c := f.can()
	wantList(t, "read", c.Read, "이름*", "학생")
	wantList(t, "write", c.Write)

	// A later miss takes a word off, and getting it right again brings it
	// back without calling it new.
	f.try("vocab", "mc", 1, false, 1)
	wantList(t, "read after a miss", f.can().Read, "이름*")
	f.try("vocab", "flip", 1, true, 0)
	wantList(t, "read again", f.can().Read, "이름*", "학생")
}

func TestCanCountsWritingAWordAsReadingIt(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "mc", 1, false, 1)
	f.try("vocab", "typed", 1, true, 0)
	c := f.can()
	wantList(t, "read", c.Read, "학생*")
	wantList(t, "write", c.Write, "학생*")

	// Misspelling it says nothing about reading it.
	f.try("vocab", "typed", 1, false, 0)
	c = f.can()
	wantList(t, "read", c.Read, "학생*")
	wantList(t, "write", c.Write)
}

// Building a word starts from its English, so like typing it that proves it can
// be read and a slip in the order of the tiles does not say that it can't.
func TestCanTakesTilesAsWritingNotReading(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "mc", 1, true, 1)
	f.try("vocab", "tiles", 1, false, 0)
	f.try("vocab", "tiles", 2, true, 0)
	c := f.can()
	wantList(t, "read", c.Read, "이름*", "학생")
	// Its syllables were given, so it is not one you can write.
	wantList(t, "write", c.Write)
}

// Only the first try at a step in a session says anything; the repeats that
// follow it are practice.
func TestCanIgnoresRepeats(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "typed", 1, false, 0)
	if _, err := f.db.Exec(`
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct)
		VALUES (1, 'vocab', 1, 'typed', 1, 1)`); err != nil {
		t.Fatal(err)
	}
	wantList(t, "write", f.can().Write)
}

func TestCanListsSolidPatterns(t *testing.T) {
	f := canFixture(t)
	f.try("exercise", "typed", 1, true, 2)
	f.try("exercise", "typed", 1, true, 1)
	wantList(t, "write on two right answers", f.can().Write)
	f.try("exercise", "typed", 1, true, 0)
	wantList(t, "write on three", f.can().Write, "N도*")

	// The letters are something you read, and what was played, heard.
	for range 3 {
		f.try("exercise", "typed", 2, true, 1)
	}
	c := f.can()
	wantList(t, "read", c.Read, "Basic vowels")
	wantList(t, "hear", c.Hear, "오이")
}

func TestCanSay(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "mc", 1, true, 5)
	f.try("vocab", "mc", 2, true, 5)
	f.try("exercise", "typed", 1, true, 5)
	f.try("vocab", "spoken", 1, true, 0)
	f.try("vocab", "spoken", 2, false, 0)
	f.try("grammar_point", "spoken", 1, true, 1)
	c := f.can()
	wantList(t, "say", c.Say, "학생*", "N도 (point)")
}

// Nobody else heard it, so saying it is well is not enough by itself: something
// about the same word or pattern has to have been answered right too.
func TestCanSayTakesMoreThanASelfMark(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "spoken", 1, true, 3)
	f.try("grammar_point", "spoken", 1, true, 3)
	f.try("vocab", "mc", 1, false, 2)
	f.try("exercise", "typed", 1, false, 2)
	wantList(t, "say on self-marks alone", f.can().Say)
	f.try("exercise", "typed", 1, true, 0)
	wantList(t, "say with an answer on the pattern", f.can().Say, "N도 (point)*")
	f.try("vocab", "mc", 1, true, 1)
	wantList(t, "say with one on the word", f.can().Say, "N도 (point)*", "학생")
}

// A solid pattern missed the last time is something to fix, so it is not listed
// here until it is put right.
func TestCanLeavesOutAPatternMissedLastTime(t *testing.T) {
	f := canFixture(t)
	for day := 12; day > 2; day-- {
		f.try("exercise", "typed", 1, true, day)
	}
	wantList(t, "write", f.can().Write, "N도")
	f.try("exercise", "typed", 1, false, 1)
	wantList(t, "write after a miss", f.can().Write)
	f.try("exercise", "typed", 1, true, 0)
	wantList(t, "write once put right", f.can().Write, "N도*")
}

// Listed as what came out of your mouth, not as the entry it is filed under.
func TestCanSayListsAWordAsItIsSaid(t *testing.T) {
	f := canFixture(t)
	f.try("vocab", "spoken", 3, true, 0)
	f.try("vocab", "mc", 3, true, 0)
	c := f.can()
	wantList(t, "say", c.Say, "안녕하세요*")
	wantList(t, "read", c.Read, "안녕하다*")
}
