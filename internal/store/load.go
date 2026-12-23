package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

// LoadLessons makes the database match the seed files exactly, in one
// transaction, without disturbing attempt history.
//
// The strategy is retire-then-revive: everything is marked retired up front,
// and each row the seed files still contain is revived as it is upserted.
// Whatever is left retired was deleted from the content and stops appearing in
// study, while its rows — and the attempts pointing at them — survive. Deleting
// outright would either break foreign keys or silently erase the history of
// every word whose spelling was ever corrected.
func (db *DB) LoadLessons(ctx context.Context, lessons []seed.Lesson) error {
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")

	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Positions are cleared to distinct negative values first. They are unique
	// across the whole table, so inserting a lesson mid-curriculum — which
	// shifts every position after it — would otherwise collide partway through
	// the reload against positions not yet reassigned.
	if _, err := tx.ExecContext(ctx,
		`UPDATE chapters SET retired_at = COALESCE(retired_at, ?), position = -id`, now); err != nil {
		return fmt.Errorf("retire chapters: %w", err)
	}

	for _, l := range lessons {
		if err := loadLesson(ctx, tx, l, now); err != nil {
			return fmt.Errorf("%s lesson %d: %w", l.Book, l.LessonNo, err)
		}
	}

	if err := retireOrphans(ctx, tx, now); err != nil {
		return err
	}
	return tx.Commit()
}

// retireOrphans retires the content of every chapter still retired once all
// lessons are loaded — the chapters whose files were deleted.
//
// loadLesson retires and revives a chapter's children only for lessons that
// are present, so without this a deleted lesson leaves its words, grammar and
// passages live under a retired chapter. Every query that forgets to join on
// chapters then serves them: in the lexicon, in weakness rankings, as grading
// context. Retiring them here makes "retired" true of the rows themselves.
//
// Nothing is deleted and ids are untouched, so restoring the file revives the
// same rows through loadLesson's upserts and their attempt history with them.
// COALESCE keeps the original retirement time for rows already retired.
func retireOrphans(ctx context.Context, tx *sql.Tx, now string) error {
	const retiredChapters = `SELECT id FROM chapters WHERE retired_at IS NOT NULL`

	if _, err := tx.ExecContext(ctx, `
		UPDATE passage_questions SET retired_at = COALESCE(retired_at, ?)
		WHERE passage_id IN (SELECT id FROM passages WHERE chapter_id IN (`+retiredChapters+`))`,
		now); err != nil {
		return fmt.Errorf("retire orphaned passage_questions: %w", err)
	}
	for _, table := range []string{"vocab", "grammar_points", "exercises", "passages"} {
		if _, err := tx.ExecContext(ctx,
			`UPDATE `+table+` SET retired_at = COALESCE(retired_at, ?)
			 WHERE chapter_id IN (`+retiredChapters+`)`, now); err != nil {
			return fmt.Errorf("retire orphaned %s: %w", table, err)
		}
	}
	return nil
}

func loadLesson(ctx context.Context, tx *sql.Tx, l seed.Lesson, now string) error {
	var chapterID int64
	err := tx.QueryRowContext(ctx, `
		INSERT INTO chapters (book, lesson_no, position, title, intro, figures, retired_at)
		VALUES (?, ?, ?, ?, ?, ?, NULL)
		ON CONFLICT (book, lesson_no) DO UPDATE SET
			position   = excluded.position,
			title      = excluded.title,
			intro      = excluded.intro,
			figures    = excluded.figures,
			retired_at = NULL
		RETURNING id`,
		l.Book, l.LessonNo, l.Position, l.Title, l.Intro, figuresJSON(l.Figures),
	).Scan(&chapterID)
	if err != nil {
		return fmt.Errorf("upsert chapter: %w", err)
	}

	// deadline_at is deliberately absent from that statement: it is set by the
	// user in the UI, not by content, and a reload must not clear it.

	if _, err := tx.ExecContext(ctx, `
		UPDATE passage_questions SET retired_at = COALESCE(retired_at, ?)
		WHERE passage_id IN (SELECT id FROM passages WHERE chapter_id = ?)`,
		now, chapterID); err != nil {
		return fmt.Errorf("retire passage_questions: %w", err)
	}
	for _, table := range []string{"vocab", "grammar_points", "exercises", "passages"} {
		if _, err := tx.ExecContext(ctx,
			`UPDATE `+table+` SET retired_at = COALESCE(retired_at, ?) WHERE chapter_id = ?`,
			now, chapterID); err != nil {
			return fmt.Errorf("retire %s: %w", table, err)
		}
	}

	for i, v := range l.Vocab {
		english, err := json.Marshal(v.English)
		if err != nil {
			return err
		}
		accept, err := json.Marshal(append([]string{}, v.Accept...))
		if err != nil {
			return err
		}
		say := ""
		if v.Say != nil {
			b, err := json.Marshal(v.Say)
			if err != nil {
				return err
			}
			say = string(b)
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO vocab (chapter_id, korean, english_json, accept_json, say_json, not_alone, pos, speech_level, irregular, notes, ord, retired_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
			ON CONFLICT (chapter_id, korean) DO UPDATE SET
				english_json = excluded.english_json,
				accept_json  = excluded.accept_json,
				say_json     = excluded.say_json,
				not_alone    = excluded.not_alone,
				pos          = excluded.pos,
				speech_level = excluded.speech_level,
				irregular    = excluded.irregular,
				notes        = excluded.notes,
				ord          = excluded.ord,
				retired_at   = NULL`,
			chapterID, v.Korean, string(english), string(accept), say, v.NotAlone, v.POS, v.SpeechLevel, v.Irregular, v.Notes, i); err != nil {
			return fmt.Errorf("upsert vocab %q: %w", v.Korean, err)
		}
	}

	// Authored grammar point ids are slugs; exercises reference them by slug and
	// need the database id.
	pointIDs := make(map[string]int64, len(l.GrammarPoints))
	for i, g := range l.GrammarPoints {
		var id int64
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO grammar_points (chapter_id, slug, title, explanation, example_korean, example_english, ord, retired_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
			ON CONFLICT (chapter_id, slug) DO UPDATE SET
				title           = excluded.title,
				explanation     = excluded.explanation,
				example_korean  = excluded.example_korean,
				example_english = excluded.example_english,
				ord             = excluded.ord,
				retired_at      = NULL
			RETURNING id`,
			chapterID, g.ID, g.Title, g.Explanation, g.Example.Korean, g.Example.English, i,
		).Scan(&id); err != nil {
			return fmt.Errorf("upsert grammar point %q: %w", g.ID, err)
		}
		pointIDs[g.ID] = id
	}

	for i, e := range l.Exercises {
		answer, err := json.Marshal(e.Answer)
		if err != nil {
			return err
		}
		var pointID any
		if e.GrammarPoint != "" {
			// seed validation guarantees the reference resolves.
			pointID = pointIDs[e.GrammarPoint]
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO exercises (chapter_id, grammar_point_id, kind, prompt, payload_json, answer_json, english, ord, generated, retired_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, NULL)
			ON CONFLICT (chapter_id, kind, prompt) DO UPDATE SET
				grammar_point_id = excluded.grammar_point_id,
				payload_json     = excluded.payload_json,
				answer_json      = excluded.answer_json,
				english          = excluded.english,
				ord              = excluded.ord,
				retired_at       = NULL`,
			chapterID, pointID, e.Kind, e.Prompt, string(e.Payload), string(answer), e.English, i); err != nil {
			return fmt.Errorf("upsert exercise %q: %w", e.Prompt, err)
		}
	}

	for n, p := range l.Passages {
		var passageID int64
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO passages (chapter_id, korean_text, ord, retired_at)
			VALUES (?, ?, ?, NULL)
			ON CONFLICT (chapter_id, korean_text) DO UPDATE SET
				ord        = excluded.ord,
				retired_at = NULL
			RETURNING id`,
			chapterID, p.Korean, n,
		).Scan(&passageID); err != nil {
			return fmt.Errorf("upsert passage: %w", err)
		}

		for i, q := range p.Questions {
			points, err := json.Marshal(q.GrammarPoints)
			if err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `
				INSERT INTO passage_questions (passage_id, idx, q, reference, grammar_points_json, retired_at)
				VALUES (?, ?, ?, ?, ?, NULL)
				ON CONFLICT (passage_id, idx) DO UPDATE SET
					q                   = excluded.q,
					reference           = excluded.reference,
					grammar_points_json = excluded.grammar_points_json,
					retired_at          = NULL`,
				passageID, i, q.Q, q.Reference, string(points)); err != nil {
				return fmt.Errorf("upsert passage question %d: %w", i, err)
			}
		}
	}

	return nil
}

// figuresJSON stores a lesson's figures as given; an absent list is "[]" so
// the API always returns an array.
func figuresJSON(f []seed.Figure) string {
	if len(f) == 0 {
		return "[]"
	}
	b, err := json.Marshal(f)
	if err != nil {
		return "[]"
	}
	return string(b)
}
