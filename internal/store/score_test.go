package store

import (
	"context"
	"database/sql"
	"io/fs"
	"path/filepath"
	"slices"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

// scored runs one session of the given attempts, whose SessionID is filled in,
// and returns its score.
func scored(t *testing.T, db *DB, mode string, attempts ...Attempt) *float64 {
	t.Helper()
	ctx := context.Background()
	id, err := db.CreateSession(ctx, nil, mode)
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range attempts {
		a.SessionID = id
		if _, err := db.RecordAttempt(ctx, a); err != nil {
			t.Fatal(err)
		}
	}
	res, err := db.EndSession(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return res.Score
}

func TestScoreCountsEachStepOnce(t *testing.T) {
	db := open(t)
	l := fullLesson(1, "하나", "둘")
	l.Passages[0].Questions = append(l.Passages[0].Questions, seed.PassageQuestion{Q: "둘이에요?", Reference: "네."})
	if err := db.LoadLessons(context.Background(), []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	const one, two = 1, 2
	on := func(itemType string, a Attempt) Attempt { a.ItemType = itemType; return a }
	overruled := func(a Attempt) Attempt { a.Correct = true; return a }

	for _, tt := range []struct {
		name     string
		mode     string
		attempts []Attempt
		want     float64
	}{
		{"every word picked right and misspelled once", ModeVocabLearn, []Attempt{
			attempt(0, one, StageMC, true), attempt(0, two, StageMC, true),
			attempt(0, one, StageTyped, false), attempt(0, two, StageTyped, false),
			// Back down the ladder and up again, until both are right.
			attempt(0, one, StageMC, true), attempt(0, two, StageMC, true),
			attempt(0, one, StageTyped, true), attempt(0, two, StageTyped, true),
		}, 0.5},
		{"tiles are a step like any other", ModeVocabLearn, []Attempt{
			attempt(0, one, StageMC, true), attempt(0, one, StageTiles, false),
			attempt(0, one, StageTiles, true), attempt(0, one, StageTyped, true),
			attempt(0, one, StageTyped, true),
		}, 2.0 / 3},
		{"every step right", ModeVocabLearn, []Attempt{
			attempt(0, one, StageMC, true), attempt(0, two, StageMC, true),
			attempt(0, one, StageTyped, true), attempt(0, two, StageTyped, true),
		}, 1},
		{"items count the same however many steps they reached", ModeVocabLearn, []Attempt{
			attempt(0, one, StageMC, false), attempt(0, one, StageTyped, false),
			attempt(0, two, StageMC, true),
		}, 0.5},
		{"a misspelling overruled", ModeVocabLearn, []Attempt{
			attempt(0, one, StageMC, true), overruled(attempt(0, one, StageTyped, false)),
		}, 1},
		{"flips only", ModeVocabFlip, []Attempt{
			attempt(0, one, StageFlip, true), attempt(0, two, StageFlip, false),
		}, 0.5},
		{"comprehension", ModeComprehension, []Attempt{
			on(ItemPassageQuestion, attempt(0, one, StageTyped, true)),
			on(ItemPassageQuestion, attempt(0, two, StageTyped, false)),
		}, 0.5},
		{"skill practice, a word and an exercise with the same id", ModeSkillPractice, []Attempt{
			attempt(0, one, StageTyped, true),
			on(ItemExercise, attempt(0, one, StageTyped, false)),
		}, 0.5},
	} {
		t.Run(tt.name, func(t *testing.T) {
			if got := scored(t, db, tt.mode, tt.attempts...); got == nil || *got != tt.want {
				t.Errorf("score = %v, want %v", show(got), tt.want)
			}
		})
	}
}

// oldScoreSQL is how sessions were scored before migration 008.
const oldScoreSQL = `
	UPDATE sessions SET score = (
		SELECT AVG(a.correct) FROM attempts a WHERE a.id IN (
			SELECT MIN(id) FROM attempts WHERE session_id = sessions.id GROUP BY item_type, item_id))
	WHERE ended_at IS NOT NULL`

// Scores stored before a session was scored by step are worked out again, or a
// lesson's average would mix two meanings of the word.
func TestMigrationRescoresFinishedSessions(t *testing.T) {
	path := filepath.Join(t.TempDir(), "korlearn.db")

	// A database as the version before left it: only the earlier migrations.
	old, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	exec := func(query string, args ...any) {
		t.Helper()
		if _, err := old.Exec(query, args...); err != nil {
			t.Fatalf("%v\n%s", err, query)
		}
	}
	exec(`CREATE TABLE schema_migrations (
		name       TEXT PRIMARY KEY,
		applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')))`)
	names, err := fs.Glob(migrationFS, "migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	slices.Sort(names)
	for _, name := range names {
		if name >= "migrations/008" {
			break
		}
		body, err := migrationFS.ReadFile(name)
		if err != nil {
			t.Fatal(err)
		}
		exec(string(body))
		exec(`INSERT INTO schema_migrations (name) VALUES (?)`, name)
	}
	const ended = "2026-12-01T00:00:00.000Z"
	exec(`INSERT INTO sessions (id, mode, ended_at) VALUES
		(1, 'vocab_learn', ?1), (2, 'vocab_flip', ?1), (3, 'grammar', ?1), (4, 'vocab_learn', NULL)`, ended)
	exec(`INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct) VALUES
		-- Both words picked right and misspelled, then drilled until right.
		(1, 'vocab', 1, 'mc', 1, 1), (1, 'vocab', 2, 'mc', 1, 1),
		(1, 'vocab', 1, 'typed', 0, 0), (1, 'vocab', 2, 'typed', 0, 0),
		(1, 'vocab', 1, 'mc', 1, 1), (1, 'vocab', 1, 'typed', 1, 1),
		(1, 'vocab', 2, 'mc', 1, 1), (1, 'vocab', 2, 'typed', 1, 1),
		-- One step each, so nothing changes.
		(2, 'vocab', 1, 'flip', 1, 1), (2, 'vocab', 2, 'flip', 0, 0),
		-- Still open.
		(4, 'vocab', 1, 'mc', 1, 1)`)
	exec(oldScoreSQL)
	var before float64
	if err := old.QueryRow(`SELECT score FROM sessions WHERE id = 1`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	if before != 1 {
		t.Fatalf("the old version scored it %v, want 1", before)
	}
	if err := old.Close(); err != nil {
		t.Fatal(err)
	}

	db, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, want := range []struct {
		id      int64
		score   any
		endedAt any
	}{
		{1, 0.5, ended},
		{2, 0.5, ended},
		{3, nil, ended}, // finished with nothing answered
		{4, nil, nil},   // an open session has no score to correct
	} {
		var score, endedAt any
		if err := db.QueryRow(`SELECT score, ended_at FROM sessions WHERE id = ?`, want.id).Scan(&score, &endedAt); err != nil {
			t.Fatal(err)
		}
		if score != want.score || endedAt != want.endedAt {
			t.Errorf("session %d: score %v, ended %v; want %v, %v", want.id, score, endedAt, want.score, want.endedAt)
		}
	}

	// The open one is finished by this version, and scored the same way.
	if _, err := db.Exec(`INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct)
		VALUES (4, 'vocab', 1, 'typed', 0, 0)`); err != nil {
		t.Fatal(err)
	}
	res, err := db.EndSession(context.Background(), 4)
	if err != nil {
		t.Fatal(err)
	}
	if res.Score == nil || *res.Score != 0.5 {
		t.Errorf("score = %v, want 0.5", show(res.Score))
	}
}
