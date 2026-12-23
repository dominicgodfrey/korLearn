package api

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

// answer is one try at a word, some days ago.
type answer struct {
	mode, word, stage string
	correct           bool
	daysAgo           int
}

// record writes answers straight to the database, since the API can only date
// one today. Each is a session of its own.
func record(t *testing.T, db *store.DB, answers ...answer) {
	t.Helper()
	for _, a := range answers {
		noon := time.Now()
		noon = time.Date(noon.Year(), noon.Month(), noon.Day(), 12, 0, 0, 0, time.Local).AddDate(0, 0, -a.daysAgo)
		res, err := db.Exec(`
			INSERT INTO sessions (chapter_id, mode)
			SELECT CASE WHEN ?1 <> 'review' THEN chapter_id END, ?1 FROM vocab WHERE korean = ?2`, a.mode, a.word)
		if err != nil {
			t.Fatal(err)
		}
		session, _ := res.LastInsertId()
		if _, err := db.Exec(`
			INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, created_at)
			SELECT ?, 'vocab', id, ?, ?, 0, ? FROM vocab WHERE korean = ?`,
			session, a.stage, a.correct, noon.UTC().Format("2006-01-02T15:04:05.000Z"), a.word); err != nil {
			t.Fatal(err)
		}
	}
}

func TestToday(t *testing.T) {
	srv, db := newTestServer(t)

	var got Today
	if code := get(t, srv, "/api/today", &got); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if got.Due != 0 || got.Review != 0 || got.NextDue != nil || got.LessonID != nil {
		t.Errorf("before anything is studied: %+v", got)
	}

	record(t, db,
		answer{store.ModeVocabLearn, "하나", store.StageTyped, true, 1},
		answer{store.ModeVocabLearn, "둘", store.StageTyped, true, 0})
	get(t, srv, "/api/today", &got)
	tomorrow := time.Now().AddDate(0, 0, 1).Format(time.DateOnly)
	if got.Due != 1 || got.Review != 1 || got.NextDue == nil || *got.NextDue != tomorrow {
		t.Errorf("one due and one resting until %s: %+v", tomorrow, got)
	}
	if got.LessonID == nil {
		t.Errorf("lesson last studied is missing")
	}

	// The lesson is the last one studied, whatever has been reviewed since.
	last := *got.LessonID
	record(t, db, answer{store.ModeReview, "하나", store.StageTyped, true, 0})
	got = Today{}
	get(t, srv, "/api/today", &got)
	if got.Due != 0 || got.LessonID == nil || *got.LessonID != last {
		t.Errorf("after the review: %+v", got)
	}
}

func TestReviewWords(t *testing.T) {
	srv, db := newTestServer(t)
	words := func(path string) []store.VocabItem {
		t.Helper()
		var questions []store.ReviewQuestion
		if code := get(t, srv, path, &questions); code != http.StatusOK || questions == nil {
			t.Fatalf("%s: status = %d, questions %v", path, code, questions)
		}
		var got []store.VocabItem
		for _, q := range questions {
			got = append(got, *q.Word)
		}
		return got
	}

	if got := words("/api/review"); len(got) != 0 {
		t.Errorf("nothing studied: %+v, want an empty list", got)
	}
	record(t, db,
		answer{store.ModeVocabLearn, "하나", store.StageTyped, true, 1},
		answer{store.ModeVocabLearn, "둘", store.StageTyped, true, 5})
	got := words("/api/review")
	if len(got) != 2 || got[0].Korean != "둘" || got[1].Korean != "하나" || got[1].English[0] != "one" {
		t.Fatalf("review = %+v, want 둘 then 하나", got)
	}

	// Asked for by id, a word comes back though it is no longer due, in the
	// order asked for and once.
	record(t, db, answer{store.ModeReview, "둘", store.StageTyped, true, 0})
	one, two := got[1].ID, got[0].ID
	got = words(fmt.Sprintf("/api/review?words=%d,%d,%d,9999", two, one, two))
	if len(got) != 2 || got[0].ID != two || got[1].ID != one {
		t.Errorf("by id = %+v", got)
	}
	if code := get(t, srv, "/api/review?words=x", nil); code != http.StatusBadRequest {
		t.Errorf("bad id status = %d", code)
	}

	// A word taken out of the lesson is not asked about again.
	if _, err := db.Exec(`UPDATE vocab SET retired_at = '2026-01-01T00:00:00.000Z' WHERE korean = '하나'`); err != nil {
		t.Fatal(err)
	}
	if got := words("/api/review"); len(got) != 0 {
		t.Errorf("review = %+v, want nothing once 하나 is retired", got)
	}
}

// An answer the learner overruled counts as right, as it does in a score.
func TestReviewReadsOverrides(t *testing.T) {
	srv, db := newTestServer(t)
	record(t, db, answer{store.ModeVocabLearn, "하나", store.StageTyped, true, 1}) // original_correct = 0
	var got Today
	if get(t, srv, "/api/today", &got); got.Due != 1 {
		t.Errorf("an answer overruled to right should enter review: %+v", got)
	}
}

func TestReviewIsCapped(t *testing.T) {
	srv, db := newTestServer(t)
	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion, Book: "Long", LessonNo: 1, Position: 1, Title: "Long", Intro: "I",
	}
	var answers []answer
	for i := range reviewMax + 5 {
		word := string(rune('가' + i))
		l.Vocab = append(l.Vocab, seed.Vocab{Korean: word, English: []string{word}, POS: "noun"})
		answers = append(answers, answer{store.ModeVocabLearn, word, store.StageTyped, true, 1 + i})
	}
	if err := db.LoadLessons(context.Background(), []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	record(t, db, answers...)

	var got Today
	get(t, srv, "/api/today", &got)
	if got.Due != reviewMax+5 || got.Review != reviewMax {
		t.Errorf("today = %+v, want %d due and %d asked", got, reviewMax+5, reviewMax)
	}
	var asked []store.ReviewQuestion
	get(t, srv, "/api/review", &asked)
	if len(asked) != reviewMax || asked[0].Word.Korean != l.Vocab[reviewMax+4].Korean {
		t.Errorf("got %d words from %q, want the %d most overdue", len(asked), asked[0].Word.Korean, reviewMax)
	}
}

// The list carries what each lesson has and what is done, for the lessons list
// and for working out what is next.
func TestListChaptersProgress(t *testing.T) {
	srv, db := newTestServer(t)
	record(t, db, answer{store.ModeVocabFlip, "하나", store.StageFlip, true, 0})
	if _, err := db.EndSession(context.Background(), 1); err != nil {
		t.Fatal(err)
	}
	var chapters []store.Chapter
	get(t, srv, "/api/chapters", &chapters)
	c := chapters[0]
	if c.Counts.Vocab != 2 || len(c.Progress) != len(store.StudyModes) {
		t.Fatalf("chapter = %+v", c)
	}
	done := map[string]store.ModuleProgress{}
	for _, p := range c.Progress {
		done[p.Mode] = p
	}
	if p := done[store.ModeVocabFlip]; p.Sessions != 1 || p.BestScore == nil {
		t.Errorf("flashcards = %+v, want done once", p)
	}
	if p := done[store.ModeVocabLearn]; p.Sessions != 0 || p.LastEndedAt != nil {
		t.Errorf("learn = %+v, want never done", p)
	}
}

// Only a review that asked something, and was finished, is one that was done.
func TestTodaySaysWhenAReviewWasDone(t *testing.T) {
	srv, db := newTestServer(t)
	ctx := context.Background()
	reviewedAt := func() *string {
		t.Helper()
		var got Today
		get(t, srv, "/api/today", &got)
		return got.ReviewedAt
	}
	id, err := db.CreateSession(ctx, nil, store.ModeReview)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.EndSession(ctx, id); err != nil {
		t.Fatal(err)
	}
	if at := reviewedAt(); at != nil {
		t.Errorf("a review with no answers counts, at %s", *at)
	}
	if id, err = db.CreateSession(ctx, nil, store.ModeReview); err != nil {
		t.Fatal(err)
	}
	if _, err := db.RecordAttempt(ctx, store.Attempt{SessionID: id, ItemType: store.ItemVocab, ItemID: 1, Stage: store.StageTyped, Correct: true}); err != nil {
		t.Fatal(err)
	}
	if at := reviewedAt(); at != nil {
		t.Errorf("a review not finished counts, at %s", *at)
	}
	if _, err := db.EndSession(ctx, id); err != nil {
		t.Fatal(err)
	}
	if reviewedAt() == nil {
		t.Error("a finished review is missing")
	}
}

// Patterns come back among the words: a sentence to write where the pattern has
// one, otherwise the exercise seen longest ago, and never one that needs a sound.
func TestReviewAsksPatternsToo(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	fill := func(point, skill, prompt, payload string) seed.Exercise {
		e := seed.Exercise{Kind: seed.KindFillBlank, GrammarPoint: point, Prompt: prompt + " ___", Answer: []string{"가"}, Payload: []byte(payload)}
		if skill != "" {
			e.Skills = []string{skill}
		}
		return e
	}
	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I",
		Vocab:         []seed.Vocab{{Korean: "하나", English: []string{"one"}, POS: "noun"}},
		GrammarPoints: []seed.GrammarPoint{{ID: "do", Title: "N도"}, {ID: "neun", Title: "N는"}, {ID: "heard", Title: "Heard"}},
		Exercises: []seed.Exercise{
			fill("do", "", "do 1", ""),                  // 1
			fill("neun", "", "neun 1", `{"speak":"가"}`), // 2, a sound
			fill("neun", "", "neun 2", ""),              // 3
			fill("neun", "", "neun 3", ""),              // 4
			{Kind: seed.KindSentence, GrammarPoint: "do", Prompt: "Me too.", Answer: []string{"저도 그래요."}}, // 5
			fill("heard", "", "heard", `{"speak":"가"}`),                                                   // 6: nothing that can be asked without a sound
			fill("", "form", "form", ""),                                                                  // 7: of no point, so by its skill
			fill("", "set", "set", ""),                                                                    // 8: a set of words, which come back one by one
			fill("", "", "loose", ""),                                                                     // 9: of nothing
		},
	}
	g, err := skills.Resolve([]seed.Lesson{l}, []skills.Skill{
		{ID: "form", Kind: skills.KindForm, Title: "Form", Book: "B", Lesson: 1},
		{ID: "set", Kind: skills.KindVocab, Title: "Set", Book: "B", Lesson: 1, Words: []string{"하나"}},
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
	srv := httptest.NewServer(New(db, nil, nil).Routes())
	defer srv.Close()

	// The lesson, three days ago, in the order the exercises have.
	noon := time.Now().AddDate(0, 0, -3).UTC().Format("2006-01-02T15:04:05.000Z")
	if _, err := db.Exec(`
		INSERT INTO sessions (chapter_id, mode) VALUES (1, 'grammar');
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, created_at)
		SELECT 1, 'exercise', id, 'typed', id <> 3, 1, ? FROM exercises ORDER BY id`, noon); err != nil {
		t.Fatal(err)
	}
	record(t, db, answer{store.ModeVocabLearn, "하나", store.StageTyped, true, 5})

	var today Today
	get(t, srv, "/api/today", &today)
	if today.Due != 4 || today.DuePatterns != 3 || today.Review != 4 {
		t.Errorf("today = %+v, want one word and three patterns", today)
	}
	asked := func(path string) []string {
		t.Helper()
		var got []store.ReviewQuestion
		if code := get(t, srv, path, &got); code != http.StatusOK {
			t.Fatalf("%s: status = %d", path, code)
		}
		out := []string{}
		for _, q := range got {
			if q.Word != nil {
				out = append(out, q.Word.Korean)
			} else {
				out = append(out, q.Exercise.Prompt)
			}
		}
		return out
	}
	if got := asked("/api/review"); !slices.Equal(got, []string{"하나", "Me too.", "neun 2 ___", "form ___"}) {
		t.Errorf("review = %q", got)
	}

	// Answered, a pattern rests, and next time it is the other exercise's turn.
	var s struct{ ID int64 }
	post(t, srv, "/api/sessions", `{"mode":"review"}`, &s)
	post(t, srv, "/api/attempts", fmt.Sprintf(`{"sessionId":%d,"itemType":"exercise","itemId":3,"stage":"typed","correct":true,"originalCorrect":true,"userAnswer":"x","elapsedMs":0}`, s.ID), nil)
	if get(t, srv, "/api/today", &today); today.Due != 3 || today.DuePatterns != 2 {
		t.Errorf("after one pattern: %+v", today)
	}
	if _, err := db.Exec(`UPDATE attempts SET created_at = ? WHERE id = (SELECT MAX(id) FROM attempts)`,
		time.Now().AddDate(0, 0, -30).UTC().Format("2006-01-02T15:04:05.000Z")); err != nil {
		t.Fatal(err)
	}
	if got := asked("/api/review"); !slices.Contains(got, "neun 3 ___") {
		t.Errorf("review a month on = %q, want the exercise seen longest ago", got)
	}

	// One left part way asks for its own questions again, due or not.
	if got := asked("/api/review?words=1&exercises=3,5,99"); !slices.Equal(got, []string{"하나", "neun 2 ___", "Me too."}) {
		t.Errorf("by id = %q", got)
	}
	if code := get(t, srv, "/api/review?exercises=x", nil); code != http.StatusBadRequest {
		t.Errorf("bad id status = %d", code)
	}
}
