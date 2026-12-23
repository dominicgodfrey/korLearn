package store

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"
)

var (
	ErrNotFound      = errors.New("not found")
	ErrSessionClosed = errors.New("session already ended")
)

// Item types an attempt can reference. attempts.item_id is polymorphic, so
// these are checked in Go rather than by a foreign key.
const (
	ItemVocab           = "vocab"
	ItemExercise        = "exercise"
	ItemPassageQuestion = "passage_question"
	// ItemGrammarPoint is a pattern's example sentence, said out loud.
	ItemGrammarPoint = "grammar_point"
)

// Rungs of the mastery ladder, recorded so first-try accuracy can be read back
// per stage later without reprocessing anything.
const (
	StageFlip  = "flip"
	StageMC    = "mc"
	StageTiles = "tiles"
	StageTyped = "typed"
	// StageSpoken is said out loud and marked by the person who said it.
	StageSpoken = "spoken"
)

var itemTables = map[string]string{
	ItemVocab:           "vocab",
	ItemExercise:        "exercises",
	ItemPassageQuestion: "passage_questions",
	ItemGrammarPoint:    "grammar_points",
}

func ValidItemType(t string) bool {
	_, ok := itemTables[t]
	return ok
}

func ValidStage(s string) bool {
	switch s {
	case StageFlip, StageMC, StageTiles, StageTyped, StageSpoken:
		return true
	}
	return false
}

// Study modes: one per module of the chapter flow, plus the cross-chapter
// review that belongs to no chapter.
//
// These are checked rather than accepted as free text because the chapter page
// derives progress by grouping sessions on this column. A typo would create a
// session that runs, scores, and then never counts as anything — the quietest
// possible bug.
const (
	// ModeListen is letters told apart by ear, in the lessons that have any.
	ModeListen     = "listen"
	ModeVocabFlip  = "vocab_flip"
	ModeVocabLearn = "vocab_learn"
	ModeGrammar    = "grammar"
	// ModeSpeak is listen and repeat: saying the lesson's sentences and words.
	ModeSpeak         = "speak"
	ModeComprehension = "comprehension"
	ModeConversation  = "conversation"
	// ModeReview is the words due back, whatever chapters they came from, so it
	// runs with a null chapter_id. See internal/review.
	ModeReview = "review"
)

// StudyModes lists the chapter modules in the order the guided flow chains
// them. ModeReview is absent: it is not part of a chapter.
var StudyModes = []string{
	ModeListen, ModeVocabFlip, ModeVocabLearn, ModeGrammar, ModeSpeak, ModeComprehension, ModeConversation,
}

func ValidMode(m string) bool {
	if m == ModeReview || m == ModeSkillPractice {
		return true
	}
	for _, s := range StudyModes {
		if m == s {
			return true
		}
	}
	return false
}

// CreateSession opens a session. chapterID is nil for comprehensive quizzes
// that span the whole curriculum.
func (db *DB) CreateSession(ctx context.Context, chapterID *int64, mode string) (int64, error) {
	if !ValidMode(mode) {
		return 0, fmt.Errorf("mode %q: %w", mode, ErrNotFound)
	}
	if chapterID != nil {
		ok, err := db.ChapterExists(ctx, *chapterID)
		if err != nil {
			return 0, err
		}
		if !ok {
			return 0, fmt.Errorf("chapter %d: %w", *chapterID, ErrNotFound)
		}
	}
	return db.insertSession(ctx, chapterID, mode, nil)
}

// CreatePracticeSession opens a skill practice session. skill is what the
// practice was asked for, "" when it drills whatever is weakest.
//
// The skill is not looked up. It is only a label the run is found again by, and
// refusing one retired since the page was opened would lose the first answer of
// a run that is otherwise fine.
func (db *DB) CreatePracticeSession(ctx context.Context, skill string) (int64, error) {
	return db.insertSession(ctx, nil, ModeSkillPractice, nullable(skill))
}

func (db *DB) insertSession(ctx context.Context, chapterID *int64, mode string, skill *string) (int64, error) {
	res, err := db.ExecContext(ctx,
		`INSERT INTO sessions (chapter_id, mode, skill) VALUES (?, ?, ?)`, chapterID, mode, skill)
	if err != nil {
		return 0, fmt.Errorf("create session: %w", err)
	}
	return res.LastInsertId()
}

// nullable stores "" as NULL.
func nullable(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

type Attempt struct {
	SessionID int64  `json:"sessionId"`
	ItemType  string `json:"itemType"`
	ItemID    int64  `json:"itemId"`
	Stage     string `json:"stage"`
	// Correct is the first go at the question. A slip put right on the spot is
	// recorded once, as the miss it began as; see TypedAnswer.tsx.
	Correct bool `json:"correct"`
	// OriginalCorrect is the grader's verdict before any manual override.
	// Scores use Correct; keeping both is what makes overrides auditable.
	OriginalCorrect bool `json:"originalCorrect"`
	// UserAnswer is what was chosen or typed. At StageTyped an empty one means
	// "I don't know": the client never checks a blank, so it is never a wrong
	// answer.
	UserAnswer string  `json:"userAnswer"`
	Rubric     *string `json:"rubric"`
	ElapsedMS  int64   `json:"elapsedMs"`
	// Key is the client's name for this answer, optional. The same key again in
	// the same session is the same answer sent twice, and is kept once.
	Key string `json:"key"`
	// Snapshot is where the run stands once this answer is in, saved with it.
	// Absent leaves the saved place alone. See SaveSnapshot.
	Snapshot json.RawMessage `json:"snapshot"`
}

// RecordAttempt appends one attempt. Nothing here ever updates a row: a
// correction is a new attempt, and the table is the source of every derived
// number in the app.
//
// The place that follows from the answer is saved in the same transaction, so a
// run is never picked up at a question whose answer is already recorded, nor
// past one that is not.
func (db *DB) RecordAttempt(ctx context.Context, a Attempt) (int64, error) {
	if !ValidItemType(a.ItemType) {
		return 0, fmt.Errorf("item type %q: %w", a.ItemType, ErrNotFound)
	}
	if !ValidStage(a.Stage) {
		return 0, fmt.Errorf("stage %q: %w", a.Stage, ErrNotFound)
	}

	// One statement inserts the row only if the session is still open and the
	// item exists, so the check and the write cannot be split. Checking first
	// and inserting second left a window in which EndSession could score and
	// close the session in between, and the attempt then landed after the
	// score it should have been part of.
	//
	// Both conditions matter for the same reason. Appending to a finished
	// session would invalidate the score already stored on it, and attempts is
	// append-only, so a bad item reference is permanent noise in the one table
	// every metric reads. The item table name comes from itemTables, never
	// from the request, so concatenating it is safe.
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	key := nullable(a.Key)
	if key != nil {
		// Sent before, and only the reply was lost. The place is written again:
		// a client whose page was closing sent what it had out of order, and
		// going through it once more in order has to end at the last one.
		var id int64
		switch err := tx.QueryRowContext(ctx,
			`SELECT id FROM attempts WHERE session_id = ? AND client_key = ?`,
			a.SessionID, a.Key).Scan(&id); {
		case err == nil:
			if err := savePlace(ctx, tx, a); err != nil {
				return 0, err
			}
			return id, tx.Commit()
		case !errors.Is(err, sql.ErrNoRows):
			return 0, fmt.Errorf("find attempt: %w", err)
		}
	}

	res, err := tx.ExecContext(ctx, `
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct,
		                      original_correct, user_answer, rubric_json, elapsed_ms, client_key)
		SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
		WHERE EXISTS (SELECT 1 FROM sessions WHERE id = ? AND ended_at IS NULL)
		  AND EXISTS (SELECT 1 FROM `+itemTables[a.ItemType]+` WHERE id = ?)`,
		a.SessionID, a.ItemType, a.ItemID, a.Stage, a.Correct,
		a.OriginalCorrect, a.UserAnswer, a.Rubric, a.ElapsedMS, key,
		a.SessionID, a.ItemID)
	if err != nil {
		return 0, fmt.Errorf("record attempt: %w", err)
	}
	if n, err := res.RowsAffected(); err != nil {
		return 0, err
	} else if n == 0 {
		// Nothing was written, so explaining why can safely take a second
		// look: whatever it finds, the attempt was refused.
		tx.Rollback()
		return 0, db.whyNotRecorded(ctx, a)
	}
	id, err := res.LastInsertId()
	if err != nil {
		return 0, err
	}
	if err := savePlace(ctx, tx, a); err != nil {
		return 0, err
	}
	return id, tx.Commit()
}

// savePlace writes the place that came with an attempt, if one did.
func savePlace(ctx context.Context, tx *sql.Tx, a Attempt) error {
	if len(a.Snapshot) == 0 {
		return nil
	}
	_, err := saveSnapshot(ctx, tx, a.SessionID, a.Snapshot)
	return err
}

// whyNotRecorded names the condition that kept an attempt out, as the
// sentinel the API maps to a status code: a missing session or item is 404, a
// closed session is 409.
func (db *DB) whyNotRecorded(ctx context.Context, a Attempt) error {
	if err := db.whyNotOpen(ctx, a.SessionID); err != nil {
		return err
	}
	return fmt.Errorf("%s %d: %w", a.ItemType, a.ItemID, ErrNotFound)
}

// whyNotOpen says what keeps a session from being written to, or nil if nothing
// does.
func (db *DB) whyNotOpen(ctx context.Context, sessionID int64) error {
	var ended *string
	switch err := db.QueryRowContext(ctx,
		`SELECT ended_at FROM sessions WHERE id = ?`, sessionID).Scan(&ended); {
	case errors.Is(err, sql.ErrNoRows):
		return fmt.Errorf("session %d: %w", sessionID, ErrNotFound)
	case err != nil:
		return err
	case ended != nil:
		return fmt.Errorf("session %d: %w", sessionID, ErrSessionClosed)
	}
	return nil
}

// SaveSnapshot overwrites the client's session state, so reloading the page
// resumes at the same card. A JSON null clears it: the run was given up for a
// fresh start, and is not to be offered again.
//
// The snapshot is opaque JSON owned entirely by the frontend reducer. The
// server deliberately does not interpret it: session flow is the client's
// business, and parsing it here would mean two implementations of the same
// state machine that could disagree.
//
// Snapshots are refused for ended sessions. There is nothing left to resume,
// and accepting one would leave state behind that EndSession already cleared.
func (db *DB) SaveSnapshot(ctx context.Context, sessionID int64, snapshot string) error {
	saved, err := saveSnapshot(ctx, db, sessionID, []byte(snapshot))
	if err != nil || saved {
		return err
	}
	return db.whyNotOpen(ctx, sessionID)
}

// saveSnapshot reports whether the session was there and still open. One
// statement, for the same reason as RecordAttempt: a session ended in another
// tab between a check and the write would get its snapshot back.
//
// It looks at one thing inside: "by" and "n", the screen a place comes from and
// which of its places it is. A page that closes hands over all it has at once, so
// an older one can land last, and then the newer one stays.
func saveSnapshot(ctx context.Context, q interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, sessionID int64, snapshot []byte) (bool, error) {
	var value any
	if !bytes.Equal(bytes.TrimSpace(snapshot), []byte("null")) {
		value = string(snapshot)
	}
	res, err := q.ExecContext(ctx,
		`UPDATE sessions SET snapshot_json = CASE
			WHEN json_extract(?1, '$.by') = json_extract(snapshot_json, '$.by')
			 AND json_extract(?1, '$.n') < json_extract(snapshot_json, '$.n') THEN snapshot_json
			ELSE ?1 END
		WHERE id = ?2 AND ended_at IS NULL`, value, sessionID)
	if err != nil {
		return false, fmt.Errorf("save snapshot: %w", err)
	}
	n, err := res.RowsAffected()
	return n > 0, err
}

// Snapshot returns the stored client state for a session, or "" if there is
// none — an open session that has not saved yet, or one already ended.
func (db *DB) Snapshot(ctx context.Context, sessionID int64) (string, error) {
	var snapshot *string
	switch err := db.QueryRowContext(ctx,
		`SELECT snapshot_json FROM sessions WHERE id = ?`, sessionID).Scan(&snapshot); {
	case errors.Is(err, sql.ErrNoRows):
		return "", fmt.Errorf("session %d: %w", sessionID, ErrNotFound)
	case err != nil:
		return "", err
	}
	if snapshot == nil {
		return "", nil
	}
	return *snapshot, nil
}

// ResumeFor is how long after its last answer a run can still be picked up, or
// after it began when the only thing kept so far is a mark on its place.
// Two weeks covers a missed week of class. Past that, "typed correctly" was too
// long ago to call a word known, and half a run then with half now would share
// one score.
const ResumeFor = 14 * 24 * time.Hour

// OpenRun is a run that was left part way, with the place to pick it up from.
type OpenRun struct {
	SessionID int64           `json:"sessionId"`
	Mode      string          `json:"mode"`
	Snapshot  json.RawMessage `json:"snapshot"`
}

// OpenRuns returns the runs that can be picked up, at most one per mode: those
// of a chapter's modules, or, with chapterID nil, of practice for one skill
// ("" for practice of whatever is weakest).
//
// Only the newest session of each mode is ever offered. A run is superseded by
// any later one, finished or not, so runs left behind need no tidying up and
// one from last month cannot surface after this week's was finished. They stay
// open for good, and that is right: their answers count toward skills, weak
// spots and the calendar like any others, while ending them would put a score
// on part of a lesson, and "100%, clean run" on two cards.
func (db *DB) OpenRuns(ctx context.Context, chapterID *int64, skill string) ([]OpenRun, error) {
	since := time.Now().UTC().Add(-ResumeFor).Format("2006-01-02T15:04:05.000Z")
	rows, err := db.QueryContext(ctx, `
		SELECT s.id, s.mode, s.snapshot_json
		FROM sessions s
		WHERE s.id IN (SELECT MAX(id) FROM sessions WHERE chapter_id IS ? AND skill IS ? GROUP BY mode)
		  AND s.ended_at IS NULL
		  AND s.snapshot_json IS NOT NULL
		  AND COALESCE((SELECT MAX(created_at) FROM attempts WHERE session_id = s.id), s.started_at) >= ?
		ORDER BY s.id`, chapterID, nullable(skill), since)
	if err != nil {
		return nil, fmt.Errorf("query open runs: %w", err)
	}
	defer rows.Close()

	runs := []OpenRun{}
	for rows.Next() {
		var r OpenRun
		var snapshot string
		if err := rows.Scan(&r.SessionID, &r.Mode, &snapshot); err != nil {
			return nil, err
		}
		r.Snapshot = json.RawMessage(snapshot)
		runs = append(runs, r)
	}
	return runs, rows.Err()
}

// sessionScoreSQL is a session's score: the mean over its items of how each one
// went on the first try at each step. Picking a word's meaning and typing the
// word are two steps, so a word picked right and misspelled scores a half.
//
// First tries measure what was known walking in, and stay comparable between
// sessions regardless of how much re-drilling happened afterward — in mastery
// mode you repeat an item until it is right, so counting every attempt would
// punish thoroughness and counting final state would always be ~100%.
//
// What a first try is, and what an item's result is, are defined once, by the
// views in migration 008 that every figure in the app reads. AVG returns NULL
// for a session with no attempts, which is stored as NULL rather than zero —
// nothing attempted is not the same as nothing right.
//
// A speak session has no score either. Its marks are the learner's own opinion
// of a recording, and a percentage of those would sit in the lesson's average
// and best score as if something had been measured.
const sessionScoreSQL = `
	SELECT AVG(r.result) FROM item_results r JOIN sessions s ON s.id = r.session_id
	WHERE r.session_id = ? AND s.mode <> '` + ModeSpeak + `'`

type SessionResult struct {
	ID      int64    `json:"id"`
	Score   *float64 `json:"score"`
	EndedAt string   `json:"endedAt"`
}

// EndSession closes a session and stores its score. Ending twice is an error:
// the second call would recompute a number the first one already published.
func (db *DB) EndSession(ctx context.Context, sessionID int64) (SessionResult, error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return SessionResult{}, err
	}
	defer tx.Rollback()

	var ended *string
	switch err := tx.QueryRowContext(ctx,
		`SELECT ended_at FROM sessions WHERE id = ?`, sessionID).Scan(&ended); {
	case errors.Is(err, sql.ErrNoRows):
		return SessionResult{}, fmt.Errorf("session %d: %w", sessionID, ErrNotFound)
	case err != nil:
		return SessionResult{}, err
	case ended != nil:
		return SessionResult{}, fmt.Errorf("session %d: %w", sessionID, ErrSessionClosed)
	}

	var score *float64
	if err := tx.QueryRowContext(ctx, sessionScoreSQL, sessionID).Scan(&score); err != nil {
		return SessionResult{}, fmt.Errorf("score session %d: %w", sessionID, err)
	}

	var endedAt string
	if err := tx.QueryRowContext(ctx, `
		UPDATE sessions
		SET ended_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), score = ?, snapshot_json = NULL
		WHERE id = ?
		RETURNING ended_at`, score, sessionID).Scan(&endedAt); err != nil {
		return SessionResult{}, fmt.Errorf("end session %d: %w", sessionID, err)
	}

	if err := tx.Commit(); err != nil {
		return SessionResult{}, err
	}
	return SessionResult{ID: sessionID, Score: score, EndedAt: endedAt}, nil
}
