package store

import (
	"context"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/skills"
)

// Marks a learner gives their own voice are kept, for a word and for a
// pattern's sentence alike, and never turned into a score.
func TestSpokenAnswersAreKeptAndNotScored(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	if err := db.LoadLessons(ctx, []seed.Lesson{fullLesson(1, "하나")}); err != nil {
		t.Fatal(err)
	}
	said := func(itemType string, correct bool) Attempt {
		a := attempt(0, 1, StageSpoken, correct)
		a.ItemType = itemType
		return a
	}
	if got := scored(t, db, ModeSpeak, said(ItemVocab, true), said(ItemGrammarPoint, false)); got != nil {
		t.Errorf("a speak session scored %v, want no score", *got)
	}
	var n int
	if err := db.QueryRow(`SELECT count(*) FROM first_tries WHERE stage = 'spoken'`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Errorf("%d spoken answers kept, want 2", n)
	}
	// The same mark given in another module is an answer like any other.
	if got := scored(t, db, ModeVocabFlip, attempt(0, 1, StageFlip, true)); got == nil || *got != 1 {
		t.Errorf("a flashcard session scored %v, want 1", show(got))
	}
}

// Listen and repeat comes right after a lesson's words are learned. "Got it"
// about how one sounded must not hide that it was misspelled a minute before,
// or practice stops asking it.
func TestSpokenMarksLeaveAnItemsRecordAlone(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	one := fullLesson(1, "하나")
	one.Vocab[0].English = []string{"one", "a"}
	if err := db.LoadLessons(ctx, []seed.Lesson{one}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO skills (slug, kind, title) VALUES ('words', 'vocab', 'Words')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO item_skills (item_type, item_id, skill_id, rank) VALUES ('vocab', 1, 1, 0)`); err != nil {
		t.Fatal(err)
	}
	scored(t, db, ModeVocabLearn, attempt(0, 1, StageMC, true), attempt(0, 1, StageTyped, false))
	scored(t, db, ModeSpeak, attempt(0, 1, StageSpoken, true))

	records, err := db.ItemRecords(ctx)
	if err != nil {
		t.Fatal(err)
	}
	listed, err := db.SkillItems(ctx, "words")
	if err != nil {
		t.Fatal(err)
	}
	if len(listed) != 1 {
		t.Fatalf("%d listed, want 1", len(listed))
	}
	practice, err := db.SkillPracticeItems(ctx, "words")
	if err != nil {
		t.Fatal(err)
	}
	if len(practice) != 1 || practice[0].Prompt != "one, a" {
		t.Errorf("asked as %+v, want its meanings as Learn puts them", practice)
	}
	for _, r := range []ItemRecord{records[skills.ItemRef{Type: ItemVocab, ID: 1}], listed[0].Record} {
		if r.Attempts != 2 || r.Correct != 1 || r.LastCorrect == nil || *r.LastCorrect {
			t.Errorf("record = %+v, want 1 of 2 right and missed last time", r)
		}
	}
}

// Each exercise is counted for the one module that asks it, or a lesson would
// offer a step that opens on nothing.
func TestByEarIsCountedApart(t *testing.T) {
	db := open(t)
	ctx := context.Background()
	l := fullLesson(1, "하나")
	pick := func(prompt, payload string) seed.Exercise {
		return seed.Exercise{Kind: seed.KindPick, Prompt: prompt, Answer: []string{"어"}, Payload: []byte(payload)}
	}
	l.Exercises = append(l.Exercises,
		pick("heard", `{"choices":["어","오"],"speak":"어"}`),
		pick("read", `{"choices":["어","오"]}`),
		// Dictation plays a sound too, and is typed in the grammar module.
		seed.Exercise{Kind: seed.KindFillBlank, Prompt: "written", Answer: []string{"어"}, Payload: []byte(`{"speak":"어"}`)},
	)
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	var want ChapterCounts
	for _, e := range l.Exercises {
		if e.ByEar() {
			want.ByEar++
		} else {
			want.Exercises++
		}
	}
	d, err := db.ChapterByID(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if d.Counts.ByEar != 1 || d.Counts.ByEar != want.ByEar || d.Counts.Exercises != want.Exercises {
		t.Errorf("counts = %+v, want %d by ear and %d exercises", d.Counts, want.ByEar, want.Exercises)
	}
}
