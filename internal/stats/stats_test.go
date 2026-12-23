package stats

import (
	"context"
	"testing"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

type fixture struct {
	db      *store.DB
	stats   *Stats
	chapter int64
	vocab   []int64
	t       *testing.T
}

// newFixture loads one chapter of vocab plus a grammar point and an exercise.
func newFixture(t *testing.T, words ...string) *fixture {
	t.Helper()
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion,
		Book:          "Fixture Book",
		LessonNo:      1,
		Position:      1,
		Title:         "Fixture",
		GrammarPoints: []seed.GrammarPoint{{ID: "fx", Title: "Fixture point"}},
		Exercises: []seed.Exercise{
			{Kind: seed.KindFillBlank, GrammarPoint: "fx", Prompt: "___", Answer: []string{"a"}},
		},
		Passages: []seed.Passage{{
			Korean:    "지문",
			Questions: []seed.PassageQuestion{{Q: "질문이에요?", Reference: "네."}},
		}},
	}
	for _, w := range words {
		l.Vocab = append(l.Vocab, seed.Vocab{Korean: w, English: []string{w}, POS: "noun"})
	}
	if err := db.LoadLessons(context.Background(), []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}

	f := &fixture{db: db, stats: New(db), t: t}
	if err := db.QueryRow(`SELECT id FROM chapters`).Scan(&f.chapter); err != nil {
		t.Fatal(err)
	}
	rows, err := db.Query(`SELECT id FROM vocab ORDER BY id`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		f.vocab = append(f.vocab, id)
	}
	return f
}

// session records a run of attempts against vocab and closes it, returning the
// stored score. results[i] is the verdict for the i'th listed item.
func (f *fixture) session(items []int64, results []bool) *float64 {
	f.t.Helper()
	ctx := context.Background()
	id, err := f.db.CreateSession(ctx, &f.chapter, "vocab_flip")
	if err != nil {
		f.t.Fatal(err)
	}
	for i, itemID := range items {
		if _, err := f.db.RecordAttempt(ctx, store.Attempt{
			SessionID: id, ItemType: store.ItemVocab, ItemID: itemID,
			Stage: store.StageMC, Correct: results[i], OriginalCorrect: results[i],
		}); err != nil {
			f.t.Fatal(err)
		}
	}
	res, err := f.db.EndSession(ctx, id)
	if err != nil {
		f.t.Fatal(err)
	}
	return res.Score
}

func TestCalendar(t *testing.T) {
	f := newFixture(t, "하나", "둘")
	f.session(f.vocab, []bool{true, false})

	days, err := f.stats.Calendar(context.Background(), "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 1 {
		t.Fatalf("got %d days, want 1", len(days))
	}
	d := days[0]
	if d.Sessions != 1 || d.Attempts != 2 || d.Items != 2 {
		t.Errorf("got sessions=%d attempts=%d items=%d, want 1/2/2", d.Sessions, d.Attempts, d.Items)
	}
	if d.Accuracy != 0.5 {
		t.Errorf("accuracy = %v, want 0.5", d.Accuracy)
	}
}

// Heat reflects effort, so re-drills count as attempts; accuracy stays first-try
// so a day cannot disagree with the sessions that made it up.
func TestCalendarCountsEffortButScoresFirstTry(t *testing.T) {
	f := newFixture(t, "하나")
	ctx := context.Background()

	id, err := f.db.CreateSession(ctx, &f.chapter, "vocab_flip")
	if err != nil {
		t.Fatal(err)
	}
	for _, correct := range []bool{false, true, true} {
		if _, err := f.db.RecordAttempt(ctx, store.Attempt{
			SessionID: id, ItemType: store.ItemVocab, ItemID: f.vocab[0],
			Stage: store.StageMC, Correct: correct, OriginalCorrect: correct,
		}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := f.db.EndSession(ctx, id); err != nil {
		t.Fatal(err)
	}

	days, err := f.stats.Calendar(ctx, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if days[0].Attempts != 3 {
		t.Errorf("attempts = %d, want 3 (all effort counts)", days[0].Attempts)
	}
	if days[0].Accuracy != 0 {
		t.Errorf("accuracy = %v, want 0 (first try only)", days[0].Accuracy)
	}
}

func TestCalendarRangeFilter(t *testing.T) {
	f := newFixture(t, "하나")
	f.session(f.vocab, []bool{true})

	days, err := f.stats.Calendar(context.Background(), "1999-01-01", "1999-12-31")
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 0 {
		t.Errorf("got %d days in an empty range, want 0", len(days))
	}
}

// Evening practice in a zone behind UTC is already "tomorrow" in UTC. Bucketing
// on the UTC date put it in a cell the dashboard treats as the future and does
// not draw, so the work vanished until midnight UTC. Days are local.
func TestCalendarBucketsByLocalDay(t *testing.T) {
	f := newFixture(t, "하나", "둘")
	f.stats.loc = time.FixedZone("UTC-5", -5*60*60)
	f.session(f.vocab, []bool{true, false})

	// Pin the two attempts either side of local midnight: 23:30 on the 10th
	// and 00:30 on the 11th in UTC-5, which are both the 11th in UTC.
	for i, at := range []string{"2026-03-11T04:30:00.000Z", "2026-03-11T05:30:00.000Z"} {
		if _, err := f.db.Exec(`UPDATE attempts SET created_at = ? WHERE item_id = ?`, at, f.vocab[i]); err != nil {
			t.Fatal(err)
		}
	}

	days, err := f.stats.Calendar(context.Background(), "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 2 {
		t.Fatalf("got %d days (%+v), want 2", len(days), days)
	}
	if days[0].Day != "2026-03-10" || days[1].Day != "2026-03-11" {
		t.Errorf("days = %s, %s; want 2026-03-10 then 2026-03-11", days[0].Day, days[1].Day)
	}
	if days[0].Accuracy != 1 || days[1].Accuracy != 0 {
		t.Errorf("accuracies = %v, %v; want 1 then 0", days[0].Accuracy, days[1].Accuracy)
	}
	for _, d := range days {
		if d.Sessions != 1 || d.Attempts != 1 || d.Items != 1 {
			t.Errorf("%s: sessions=%d attempts=%d items=%d, want 1/1/1", d.Day, d.Sessions, d.Attempts, d.Items)
		}
	}

	// One session, however many days it touched.
	if n := days[0].NewSessions + days[1].NewSessions; n != 1 {
		t.Errorf("the days add up to %d sessions, want 1", n)
	}

	// The range filter is on the local day too: asking for the 10th alone
	// returns the evening attempt, which is the 11th in UTC.
	days, err = f.stats.Calendar(context.Background(), "2026-03-10", "2026-03-10")
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 1 || days[0].Day != "2026-03-10" {
		t.Errorf("range 2026-03-10 = %+v, want just that day", days)
	}
}

// learn runs Learn vocabulary with every word picked right, misspelled once and
// then drilled until right.
func (f *fixture) learn() *float64 {
	f.t.Helper()
	ctx := context.Background()
	id, err := f.db.CreateSession(ctx, &f.chapter, store.ModeVocabLearn)
	if err != nil {
		f.t.Fatal(err)
	}
	for _, step := range []struct {
		stage   string
		correct bool
	}{{store.StageMC, true}, {store.StageTyped, false}, {store.StageMC, true}, {store.StageTyped, true}} {
		for _, word := range f.vocab {
			if _, err := f.db.RecordAttempt(ctx, store.Attempt{
				SessionID: id, ItemType: store.ItemVocab, ItemID: word,
				Stage: step.stage, Correct: step.correct, OriginalCorrect: step.correct,
			}); err != nil {
				f.t.Fatal(err)
			}
		}
	}
	res, err := f.db.EndSession(ctx, id)
	if err != nil {
		f.t.Fatal(err)
	}
	return res.Score
}

// The end screen shows the stored score, and the calendar has to say the same
// of the same run.
func TestMisspellingEveryWordReadsHalfEverywhere(t *testing.T) {
	f := newFixture(t, "하나", "둘")
	ctx := context.Background()
	score := f.learn()
	if score == nil || *score != 0.5 {
		t.Fatalf("score = %v, want 0.5", score)
	}

	days, err := f.stats.Calendar(ctx, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if d := days[0]; d.Items != 2 || d.Correct != 1 || d.Accuracy != *score || d.Attempts != 8 {
		t.Errorf("day = %+v, want 8 answers on 2 items, half right", d)
	}
}

// A day is scored like a session: each item counts the same, however many steps
// of it were reached.
func TestCalendarScoresLikeASession(t *testing.T) {
	f := newFixture(t, "하나", "둘")
	ctx := context.Background()
	id, err := f.db.CreateSession(ctx, &f.chapter, store.ModeVocabLearn)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range []store.Attempt{
		{ItemID: f.vocab[0], Stage: store.StageMC},
		{ItemID: f.vocab[0], Stage: store.StageTyped},
		{ItemID: f.vocab[1], Stage: store.StageMC, Correct: true, OriginalCorrect: true},
	} {
		a.SessionID, a.ItemType = id, store.ItemVocab
		if _, err := f.db.RecordAttempt(ctx, a); err != nil {
			t.Fatal(err)
		}
	}
	res, err := f.db.EndSession(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	days, err := f.stats.Calendar(ctx, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if *res.Score != 0.5 || days[0].Accuracy != *res.Score {
		t.Errorf("session scored %v, its day %v; want 0.5 for both", *res.Score, days[0].Accuracy)
	}
}

// What was said out loud is time spent, and no more: its marks are the
// learner's own, so a speak session has no score and neither has its day.
func TestCalendarLeavesSpokenMarksOutOfAccuracy(t *testing.T) {
	f := newFixture(t, "하나", "둘")
	ctx := context.Background()
	f.session(f.vocab[:1], []bool{true})
	id, err := f.db.CreateSession(ctx, &f.chapter, store.ModeSpeak)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.RecordAttempt(ctx, store.Attempt{
		SessionID: id, ItemType: store.ItemVocab, ItemID: f.vocab[1], Stage: store.StageSpoken,
	}); err != nil {
		t.Fatal(err)
	}
	days, err := f.stats.Calendar(ctx, "", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(days) != 1 {
		t.Fatalf("%d days, want 1", len(days))
	}
	if d := days[0]; d.Attempts != 2 || d.Sessions != 2 || d.Items != 1 || d.Accuracy != 1 {
		t.Errorf("day = %+v, want 2 attempts in 2 sessions, and 1 item all right", d)
	}
}

// Progress once took time with the square of the history: seconds after a few
// months of study, with every other request waiting behind it.
func TestProgressStaysFastWithALongHistory(t *testing.T) {
	f := newFixture(t, "가")
	if _, err := f.db.Exec(`
		WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 6000)
		INSERT INTO sessions (id, chapter_id, mode, started_at, ended_at)
		SELECT i, ?, 'grammar', '2026-01-01T00:00:00.000Z', '2026-01-01T00:01:00.000Z' FROM n`, f.chapter); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.Exec(`
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, created_at)
		SELECT s.id, 'exercise', e.id, 'typed', s.id % 2, s.id % 2, s.started_at FROM sessions s, exercises e
		UNION ALL
		SELECT s.id, 'vocab', v.id, 'typed', s.id % 2, s.id % 2, s.started_at FROM sessions s, vocab v`); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if days, err := f.stats.Calendar(ctx, "", ""); err != nil || len(days) != 1 || days[0].Attempts != 12000 {
		t.Errorf("calendar = %+v, %v", days, err)
	}
	if _, err := f.stats.Can(ctx, time.Now()); err != nil {
		t.Errorf("what you can do: %v", err)
	}
	if records, err := f.db.ItemRecords(ctx); err != nil || len(records) != 2 {
		t.Errorf("records = %v, %v", records, err)
	}
	if tries, err := f.db.ReviewTries(ctx); err != nil || len(tries) == 0 {
		t.Errorf("%d tries for review, %v", len(tries), err)
	}
}
