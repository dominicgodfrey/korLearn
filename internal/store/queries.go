package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

// Retired content stays in the database to keep attempt history intact, so
// every read here filters it out. A query that forgets to would resurrect
// vocabulary the author deleted.

type Chapter struct {
	ID         int64   `json:"id"`
	Book       string  `json:"book"`
	LessonNo   int     `json:"lessonNo"`
	Position   int     `json:"position"`
	Title      string  `json:"title"`
	DeadlineAt *string `json:"deadlineAt"`
	VocabCount int     `json:"vocabCount"`
	// Counts and Progress are what there is to do in the chapter and what has
	// been done. What to do next is worked out from the two of them, over the
	// whole list as much as over one chapter.
	Counts   ChapterCounts    `json:"counts"`
	Progress []ModuleProgress `json:"progress"`
}

// ChapterCounts is what each module has to work with. A zero here is why a
// module is not offered rather than opening onto an empty screen.
type ChapterCounts struct {
	Vocab   int `json:"vocab"`
	Grammar int `json:"grammar"`
	// Exercises is what the grammar step asks and ByEar what the listen step
	// does; no exercise is in both.
	Exercises int `json:"exercises"`
	ByEar     int `json:"byEar"`
	Passages  int `json:"passages"`
}

const chapterColumns = `
	c.id, c.book, c.lesson_no, c.position, c.title, c.deadline_at,
	(SELECT count(*) FROM vocab          x WHERE x.chapter_id = c.id AND x.retired_at IS NULL),
	(SELECT count(*) FROM grammar_points x WHERE x.chapter_id = c.id AND x.retired_at IS NULL),
	(SELECT count(*) FROM exercises      x WHERE x.chapter_id = c.id AND x.retired_at IS NULL AND NOT ` + byEarSQL + `),
	(SELECT count(*) FROM exercises      x WHERE x.chapter_id = c.id AND x.retired_at IS NULL AND ` + byEarSQL + `),
	(SELECT count(*) FROM passages       x WHERE x.chapter_id = c.id AND x.retired_at IS NULL)`

// scanChapter reads chapterColumns and then whatever else was selected. The
// progress is a query of its own.
func scanChapter(row interface{ Scan(...any) error }, c *Chapter, more ...any) error {
	err := row.Scan(append([]any{&c.ID, &c.Book, &c.LessonNo, &c.Position, &c.Title, &c.DeadlineAt,
		&c.Counts.Vocab, &c.Counts.Grammar, &c.Counts.Exercises, &c.Counts.ByEar, &c.Counts.Passages}, more...)...)
	c.VocabCount = c.Counts.Vocab
	return err
}

func (db *DB) Chapters(ctx context.Context) ([]Chapter, error) {
	progress, err := db.moduleProgress(ctx, nil)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `
		SELECT `+chapterColumns+`
		FROM chapters c
		WHERE c.retired_at IS NULL
		ORDER BY c.position`)
	if err != nil {
		return nil, fmt.Errorf("query chapters: %w", err)
	}
	defer rows.Close()

	chapters := []Chapter{}
	for rows.Next() {
		var c Chapter
		if err := scanChapter(rows, &c); err != nil {
			return nil, err
		}
		c.Progress = everyModule(progress[c.ID])
		chapters = append(chapters, c)
	}
	return chapters, rows.Err()
}

type VocabItem struct {
	ID      int64    `json:"id"`
	Korean  string   `json:"korean"`
	English []string `json:"english"`
	Accept  []string `json:"accept"`
	// Say is the word as it is really said, null when that is Korean as it stands.
	Say *seed.Say `json:"say"`
	// NotAlone is whether it is never said by itself.
	NotAlone    bool    `json:"notAlone"`
	POS         string  `json:"pos"`
	SpeechLevel string  `json:"speechLevel"`
	Irregular   *string `json:"irregular"`
	Notes       string  `json:"notes"`
	// TypedBefore is whether it has ever been typed right, in any run. Learn
	// leaves out the step that leads up to typing for a word that has.
	TypedBefore bool `json:"typedBefore"`
}

func (db *DB) ChapterVocab(ctx context.Context, chapterID int64) ([]VocabItem, error) {
	return db.vocab(ctx, `v.chapter_id = ?`, chapterID)
}

// Words returns the live words among ids, in the order asked for. One that has
// left the content since is left out.
func (db *DB) Words(ctx context.Context, ids []int64) ([]VocabItem, error) {
	list, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	found, err := db.vocab(ctx, `v.id IN (SELECT value FROM json_each(?))`, string(list))
	if err != nil {
		return nil, err
	}
	byID := make(map[int64]VocabItem, len(found))
	for _, v := range found {
		byID[v.ID] = v
	}
	words := make([]VocabItem, 0, len(found))
	for _, id := range ids {
		if v, ok := byID[id]; ok {
			words = append(words, v)
			delete(byID, id)
		}
	}
	return words, nil
}

func (db *DB) vocab(ctx context.Context, where string, arg any) ([]VocabItem, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT v.id, v.korean, v.english_json, v.accept_json, v.say_json, v.not_alone, v.pos, v.speech_level, v.irregular, v.notes,
		       EXISTS (SELECT 1 FROM attempts a
		               WHERE a.item_type = 'vocab' AND a.item_id = v.id
		                 AND a.stage = 'typed' AND a.correct = 1)
		FROM vocab v
		JOIN chapters c ON c.id = v.chapter_id
		WHERE `+where+` AND v.retired_at IS NULL AND c.retired_at IS NULL
		ORDER BY v.ord, v.id`, arg)
	if err != nil {
		return nil, fmt.Errorf("query vocab: %w", err)
	}
	defer rows.Close()

	items := []VocabItem{}
	for rows.Next() {
		var (
			v                    VocabItem
			english, accept, say string
		)
		if err := rows.Scan(&v.ID, &v.Korean, &english, &accept, &say, &v.NotAlone, &v.POS, &v.SpeechLevel, &v.Irregular, &v.Notes, &v.TypedBefore); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(english), &v.English); err != nil {
			return nil, fmt.Errorf("vocab %d: bad english_json: %w", v.ID, err)
		}
		if err := json.Unmarshal([]byte(accept), &v.Accept); err != nil {
			return nil, fmt.Errorf("vocab %d: bad accept_json: %w", v.ID, err)
		}
		if say != "" {
			if err := json.Unmarshal([]byte(say), &v.Say); err != nil {
				return nil, fmt.Errorf("vocab %d: bad say_json: %w", v.ID, err)
			}
		}
		items = append(items, v)
	}
	return items, rows.Err()
}

type GrammarPointItem struct {
	ID             int64  `json:"id"`
	Slug           string `json:"slug"`
	Title          string `json:"title"`
	Explanation    string `json:"explanation"`
	ExampleKorean  string `json:"exampleKorean"`
	ExampleEnglish string `json:"exampleEnglish"`
}

func (db *DB) ChapterGrammar(ctx context.Context, chapterID int64) ([]GrammarPointItem, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT id, slug, title, explanation, example_korean, example_english
		FROM grammar_points
		WHERE chapter_id = ? AND retired_at IS NULL
		ORDER BY ord, id`, chapterID)
	if err != nil {
		return nil, fmt.Errorf("query grammar points: %w", err)
	}
	defer rows.Close()

	points := []GrammarPointItem{}
	for rows.Next() {
		var p GrammarPointItem
		if err := rows.Scan(&p.ID, &p.Slug, &p.Title, &p.Explanation,
			&p.ExampleKorean, &p.ExampleEnglish); err != nil {
			return nil, err
		}
		points = append(points, p)
	}
	return points, rows.Err()
}

type ExerciseItem struct {
	ID   int64  `json:"id"`
	Kind string `json:"kind"`
	// GrammarPointSlug is empty for exercises not attributed to a point. The
	// slug rather than the id, because the grammar module groups by the point
	// it is currently teaching and already knows it by slug.
	GrammarPointSlug string   `json:"grammarPointSlug"`
	Prompt           string   `json:"prompt"`
	Answer           []string `json:"answer"`
	// Payload is kind-specific and passed through verbatim: matching pairs, or
	// the choices of a pick. Raw so the server does not need to know each kind's shape.
	Payload json.RawMessage `json:"payload"`
	// English is what the sentence means, or empty where the lesson does not say.
	English string `json:"english"`
}

func (db *DB) ChapterExercises(ctx context.Context, chapterID int64) ([]ExerciseItem, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT e.id, e.kind, COALESCE(g.slug, ''), e.prompt, e.answer_json, e.payload_json, e.english
		FROM exercises e
		LEFT JOIN grammar_points g ON g.id = e.grammar_point_id
		WHERE e.chapter_id = ? AND e.retired_at IS NULL
		ORDER BY e.ord, e.id`, chapterID)
	if err != nil {
		return nil, fmt.Errorf("query exercises: %w", err)
	}
	defer rows.Close()

	items := []ExerciseItem{}
	for rows.Next() {
		var (
			e               ExerciseItem
			answer, payload string
		)
		if err := rows.Scan(&e.ID, &e.Kind, &e.GrammarPointSlug, &e.Prompt, &answer, &payload, &e.English); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(answer), &e.Answer); err != nil {
			return nil, fmt.Errorf("exercise %d: bad answer_json: %w", e.ID, err)
		}
		if payload == "" {
			payload = "null"
		}
		e.Payload = json.RawMessage(payload)
		items = append(items, e)
	}
	return items, rows.Err()
}

type PassageQuestionItem struct {
	ID int64  `json:"id"`
	Q  string `json:"q"`
	// Reference is the model answer. It is sent to the client because grading
	// is self-assessment against it for now; when the LLM grader lands this
	// should stop leaving the server before an answer is submitted.
	Reference     string   `json:"reference"`
	GrammarPoints []string `json:"grammarPoints"`
}

type PassageItem struct {
	ID        int64                 `json:"id"`
	Korean    string                `json:"korean"`
	Questions []PassageQuestionItem `json:"questions"`
}

func (db *DB) ChapterPassages(ctx context.Context, chapterID int64) ([]PassageItem, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT p.id, p.korean_text, q.id, q.q, q.reference, q.grammar_points_json
		FROM passages p
		JOIN passage_questions q ON q.passage_id = p.id AND q.retired_at IS NULL
		WHERE p.chapter_id = ? AND p.retired_at IS NULL
		ORDER BY p.ord, p.id, q.idx`, chapterID)
	if err != nil {
		return nil, fmt.Errorf("query passages: %w", err)
	}
	defer rows.Close()

	// A passage with no live questions is dropped by the join, which is right:
	// the comprehension module has nothing to ask about it.
	passages := []PassageItem{}
	for rows.Next() {
		var (
			passageID int64
			korean    string
			q         PassageQuestionItem
			points    string
		)
		if err := rows.Scan(&passageID, &korean, &q.ID, &q.Q, &q.Reference, &points); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(points), &q.GrammarPoints); err != nil {
			return nil, fmt.Errorf("passage question %d: bad grammar_points_json: %w", q.ID, err)
		}
		if n := len(passages); n > 0 && passages[n-1].ID == passageID {
			passages[n-1].Questions = append(passages[n-1].Questions, q)
			continue
		}
		passages = append(passages, PassageItem{
			ID: passageID, Korean: korean, Questions: []PassageQuestionItem{q},
		})
	}
	return passages, rows.Err()
}

// GradingContext is everything needed to grade one answer, looked up from the
// question's id.
//
// The client already holds the reference answer, but the grader reads this
// instead: a request that carries its own marking scheme is one the client can
// rewrite, and this is also what lets the reference stop being sent to the
// browser once grading no longer needs it there.
type GradingContext struct {
	Question  string
	Reference string
	Passage   string
	ChapterID int64
	// Position scopes the lexicon handed to the model, so a correction is
	// never written with vocabulary from a chapter not yet reached.
	Position int
}

func (db *DB) GradingContext(ctx context.Context, questionID int64) (GradingContext, error) {
	var g GradingContext
	err := db.QueryRowContext(ctx, `
		SELECT q.q, q.reference, p.korean_text, c.id, c.position
		FROM passage_questions q
		JOIN passages p ON p.id = q.passage_id
		JOIN chapters c ON c.id = p.chapter_id
		WHERE q.id = ? AND q.retired_at IS NULL AND p.retired_at IS NULL AND c.retired_at IS NULL`,
		questionID,
	).Scan(&g.Question, &g.Reference, &g.Passage, &g.ChapterID, &g.Position)
	if errors.Is(err, sql.ErrNoRows) {
		return GradingContext{}, fmt.Errorf("passage question %d: %w", questionID, ErrNotFound)
	}
	if err != nil {
		return GradingContext{}, fmt.Errorf("grading context for question %d: %w", questionID, err)
	}
	return g, nil
}

// ModuleProgress is one module's history within a chapter.
//
// There is no completion column anywhere: "done" is a finished session in that
// mode, derived on read. A flag would be a second source of truth that could
// disagree with the attempts it was supposed to summarize.
type ModuleProgress struct {
	Mode string `json:"mode"`
	// Sessions counts finished runs. Zero means never completed, which is what
	// the chapter page draws as an unchecked tile.
	Sessions    int      `json:"sessions"`
	LastEndedAt *string  `json:"lastEndedAt"`
	BestScore   *float64 `json:"bestScore"`
}

// ChapterProgress reports every module of a chapter. See everyModule.
func (db *DB) ChapterProgress(ctx context.Context, chapterID int64) ([]ModuleProgress, error) {
	progress, err := db.moduleProgress(ctx, &chapterID)
	if err != nil {
		return nil, err
	}
	return everyModule(progress[chapterID]), nil
}

// moduleProgress reads the modules finished at least once, by chapter and mode:
// one chapter's, or with nil all of them.
func (db *DB) moduleProgress(ctx context.Context, chapterID *int64) (map[int64]map[string]ModuleProgress, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT chapter_id, mode, count(*), max(ended_at), max(score)
		FROM sessions
		WHERE chapter_id = COALESCE(?, chapter_id) AND ended_at IS NOT NULL
		GROUP BY chapter_id, mode`, chapterID)
	if err != nil {
		return nil, fmt.Errorf("query chapter progress: %w", err)
	}
	defer rows.Close()

	out := map[int64]map[string]ModuleProgress{}
	for rows.Next() {
		var chapter int64
		var p ModuleProgress
		if err := rows.Scan(&chapter, &p.Mode, &p.Sessions, &p.LastEndedAt, &p.BestScore); err != nil {
			return nil, err
		}
		if out[chapter] == nil {
			out[chapter] = map[string]ModuleProgress{}
		}
		out[chapter][p.Mode] = p
	}
	return out, rows.Err()
}

// everyModule lists a chapter's progress in flow order, the modules never run
// included. Those are zeroes rather than omitted: making the caller reconcile a
// partial list is how a new module silently stops appearing.
func everyModule(done map[string]ModuleProgress) []ModuleProgress {
	progress := make([]ModuleProgress, 0, len(StudyModes))
	for _, mode := range StudyModes {
		p := done[mode]
		p.Mode = mode
		progress = append(progress, p)
	}
	return progress
}

// ChapterDetail is everything the chapter page needs in one request: the
// chapter, the English intro and the figures.
type ChapterDetail struct {
	Chapter
	Intro   string          `json:"intro"`
	Figures json.RawMessage `json:"figures"`
}

// soundSQL is whether a row of exercises is answered from a sound. CASE keeps the
// payload from being read where it may be empty, which is not JSON.
const soundSQL = `CASE WHEN payload_json <> '' THEN COALESCE(json_extract(payload_json, '$.speak'), '') <> '' ELSE 0 END`

// byEarSQL is seed's Exercise.ByEar for a row of exercises.
const byEarSQL = `(kind = 'pick' AND ` + soundSQL + `)`

// ChapterByID returns the detail for one chapter, or ErrNotFound.
func (db *DB) ChapterByID(ctx context.Context, chapterID int64) (ChapterDetail, error) {
	var d ChapterDetail
	var figures string
	err := scanChapter(db.QueryRowContext(ctx, `
		SELECT `+chapterColumns+`, c.intro, c.figures
		FROM chapters c
		WHERE c.id = ? AND c.retired_at IS NULL`, chapterID), &d.Chapter, &d.Intro, &figures)
	if errors.Is(err, sql.ErrNoRows) {
		return ChapterDetail{}, fmt.Errorf("chapter %d: %w", chapterID, ErrNotFound)
	}
	if err != nil {
		return ChapterDetail{}, fmt.Errorf("query chapter %d: %w", chapterID, err)
	}
	d.Figures = json.RawMessage(figures)

	d.Progress, err = db.ChapterProgress(ctx, chapterID)
	if err != nil {
		return ChapterDetail{}, err
	}
	return d, nil
}

// ChapterExists distinguishes an empty chapter from one that is not there,
// so the API can answer 404 instead of an empty list.
func (db *DB) ChapterExists(ctx context.Context, chapterID int64) (bool, error) {
	var n int
	err := db.QueryRowContext(ctx,
		`SELECT count(*) FROM chapters WHERE id = ? AND retired_at IS NULL`, chapterID).Scan(&n)
	return n > 0, err
}
