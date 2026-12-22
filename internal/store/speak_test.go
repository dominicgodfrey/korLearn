package store

import (
	"context"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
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
