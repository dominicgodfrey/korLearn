package store

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/skills"
)

// LoadSkills makes the skill tables match a resolved graph. It runs after
// LoadLessons, since skills point at chapters and tags point at items by their
// natural keys, which only resolve to ids once the lessons are in.
func (db *DB) LoadSkills(ctx context.Context, g *skills.Graph) error {
	now := time.Now().UTC().Format("2006-01-02T15:04:05.000Z")
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	// Tags are rebuilt for items the content still has. A retired item keeps the
	// tags it had: rewording a prompt retires the old one, and what was answered
	// under it is still evidence about the skill.
	if _, err := tx.ExecContext(ctx, `
		DELETE FROM item_skills
		WHERE CASE item_type
			WHEN 'vocab' THEN item_id IN (SELECT id FROM vocab WHERE retired_at IS NULL)
			WHEN 'exercise' THEN item_id IN (SELECT id FROM exercises WHERE retired_at IS NULL)
			WHEN 'grammar_point' THEN item_id IN (SELECT id FROM grammar_points WHERE retired_at IS NULL)
			ELSE item_id IN (
				SELECT pq.id FROM passage_questions pq JOIN passages p ON p.id = pq.passage_id
				WHERE p.retired_at IS NULL AND pq.retired_at IS NULL)
		END`); err != nil {
		return fmt.Errorf("reset item skills: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM skill_requires`); err != nil {
		return fmt.Errorf("reset skill requires: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `UPDATE skills SET retired_at = COALESCE(retired_at, ?)`, now); err != nil {
		return fmt.Errorf("retire skills: %w", err)
	}

	ids := make(map[string]int64, len(g.Skills))
	for i, s := range g.Skills {
		var chapterID any
		if s.Lesson != 0 {
			var id int64
			if err := tx.QueryRowContext(ctx,
				`SELECT id FROM chapters WHERE book = ? AND lesson_no = ? AND retired_at IS NULL`,
				s.Book, s.Lesson).Scan(&id); err != nil {
				return fmt.Errorf("skill %q: chapter %s lesson %d: %w", s.ID, s.Book, s.Lesson, err)
			}
			chapterID = id
		}
		var id int64
		if err := tx.QueryRowContext(ctx, `
			INSERT INTO skills (slug, kind, title, summary, source, chapter_id, ord, retired_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
			ON CONFLICT (slug) DO UPDATE SET
				kind = excluded.kind, title = excluded.title, summary = excluded.summary,
				source = excluded.source, chapter_id = excluded.chapter_id, ord = excluded.ord,
				retired_at = NULL
			RETURNING id`,
			s.ID, s.Kind, s.Title, s.Summary, s.Source, chapterID, i).Scan(&id); err != nil {
			return fmt.Errorf("upsert skill %q: %w", s.ID, err)
		}
		ids[s.ID] = id
	}

	for _, s := range g.Skills {
		for _, r := range s.Requires {
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO skill_requires (skill_id, requires_id) VALUES (?, ?)`, ids[s.ID], ids[r]); err != nil {
				return fmt.Errorf("skill %q requires %q: %w", s.ID, r, err)
			}
		}
	}

	for _, t := range g.Tags {
		itemID, err := tagItemID(ctx, tx, t)
		if err != nil {
			return err
		}
		for rank, sk := range t.Skills {
			if _, err := tx.ExecContext(ctx,
				`INSERT INTO item_skills (item_type, item_id, skill_id, rank) VALUES (?, ?, ?, ?)`,
				t.ItemType, itemID, ids[sk], rank); err != nil {
				return fmt.Errorf("tag %s %d with %q: %w", t.ItemType, itemID, sk, err)
			}
		}
	}
	if err := tagRetired(ctx, tx); err != nil {
		return err
	}
	return tx.Commit()
}

// tagRetired tags retired items that never had a tag, by the grammar points they
// were stored with. A database last used before there were skills holds answers
// to questions that have been reworded since, and without this they would count
// on Progress and be missing from Skills.
func tagRetired(ctx context.Context, tx *sql.Tx) error {
	for _, q := range []string{`
		INSERT INTO item_skills (item_type, item_id, skill_id, rank)
		SELECT 'exercise', e.id, s.id, 0
		FROM exercises e
		JOIN grammar_points g ON g.id = e.grammar_point_id
		JOIN skills s ON s.slug = g.slug AND s.chapter_id = g.chapter_id AND s.retired_at IS NULL
		WHERE e.retired_at IS NOT NULL
			AND NOT EXISTS (SELECT 1 FROM item_skills i WHERE i.item_type = 'exercise' AND i.item_id = e.id)`, `
		INSERT OR IGNORE INTO item_skills (item_type, item_id, skill_id, rank)
		SELECT 'passage_question', q.id, s.id, j.key
		FROM passage_questions q
		JOIN passages p ON p.id = q.passage_id
		JOIN json_each(q.grammar_points_json) j
		JOIN skills s ON s.slug = j.value AND s.chapter_id = p.chapter_id AND s.retired_at IS NULL
		WHERE (q.retired_at IS NOT NULL OR p.retired_at IS NOT NULL)
			AND NOT EXISTS (SELECT 1 FROM item_skills i WHERE i.item_type = 'passage_question' AND i.item_id = q.id)`,
	} {
		if _, err := tx.ExecContext(ctx, q); err != nil {
			return fmt.Errorf("tag retired items: %w", err)
		}
	}
	return nil
}

func tagItemID(ctx context.Context, tx *sql.Tx, t skills.Tag) (int64, error) {
	const chapter = `(SELECT id FROM chapters WHERE book = ? AND lesson_no = ?)`
	var (
		q    string
		args []any
	)
	switch t.ItemType {
	case skills.ItemVocab:
		q = `SELECT id FROM vocab WHERE chapter_id = ` + chapter + ` AND korean = ?`
		args = []any{t.Book, t.Lesson, t.Korean}
	case skills.ItemExercise:
		q = `SELECT id FROM exercises WHERE chapter_id = ` + chapter + ` AND kind = ? AND prompt = ?`
		args = []any{t.Book, t.Lesson, t.Kind, t.Prompt}
	case skills.ItemGrammarPoint:
		q = `SELECT id FROM grammar_points WHERE chapter_id = ` + chapter + ` AND slug = ?`
		args = []any{t.Book, t.Lesson, t.Point}
	case skills.ItemPassageQuestion:
		q = `SELECT pq.id FROM passage_questions pq JOIN passages p ON p.id = pq.passage_id
		     WHERE p.chapter_id = ` + chapter + ` AND p.korean_text = ? AND pq.idx = ?`
		args = []any{t.Book, t.Lesson, t.Passage, t.Index}
	default:
		return 0, fmt.Errorf("unknown item type %q", t.ItemType)
	}
	var id int64
	if err := tx.QueryRowContext(ctx, q, args...).Scan(&id); err != nil {
		return 0, fmt.Errorf("find %s item for tag %+v: %w", t.ItemType, t, err)
	}
	return id, nil
}

// SkillRow is a live skill as stored, with its direct prerequisites.
type SkillRow struct {
	Slug      string   `json:"id"`
	Kind      string   `json:"kind"`
	Title     string   `json:"title"`
	Summary   string   `json:"summary"`
	Source    string   `json:"source"`
	ChapterID *int64   `json:"chapterId"`
	Position  int      `json:"position"`
	Book      string   `json:"book"`
	LessonNo  int      `json:"lessonNo"`
	Requires  []string `json:"requires"`
	// Items is how many live study items are tagged with the skill. Its grammar
	// point is not one of them: that is said out loud with its lesson, and
	// cannot be asked in practice.
	Items int `json:"items"`
}

// Skills returns every live skill in teaching order.
func (db *DB) Skills(ctx context.Context) ([]SkillRow, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT s.slug, s.kind, s.title, s.summary, s.source, s.chapter_id,
		       COALESCE(c.position, 0), COALESCE(c.book, ''), COALESCE(c.lesson_no, 0),
		       (SELECT count(*) FROM item_skills i WHERE i.skill_id = s.id AND (
		            (i.item_type = 'vocab' AND i.item_id IN (SELECT id FROM vocab WHERE retired_at IS NULL))
		         OR (i.item_type = 'exercise' AND i.item_id IN (SELECT id FROM exercises WHERE retired_at IS NULL))
		         OR (i.item_type = 'passage_question' AND i.item_id IN (
		               SELECT pq.id FROM passage_questions pq JOIN passages p ON p.id = pq.passage_id
		               WHERE p.retired_at IS NULL AND pq.retired_at IS NULL))))
		FROM skills s
		LEFT JOIN chapters c ON c.id = s.chapter_id
		WHERE s.retired_at IS NULL
		ORDER BY COALESCE(c.position, 0), s.ord`)
	if err != nil {
		return nil, fmt.Errorf("query skills: %w", err)
	}
	defer rows.Close()

	out := []SkillRow{}
	index := map[string]int{}
	for rows.Next() {
		var s SkillRow
		if err := rows.Scan(&s.Slug, &s.Kind, &s.Title, &s.Summary, &s.Source, &s.ChapterID,
			&s.Position, &s.Book, &s.LessonNo, &s.Items); err != nil {
			return nil, err
		}
		s.Requires = []string{}
		index[s.Slug] = len(out)
		out = append(out, s)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	req, err := db.QueryContext(ctx, `
		SELECT a.slug, b.slug FROM skill_requires r
		JOIN skills a ON a.id = r.skill_id
		JOIN skills b ON b.id = r.requires_id
		WHERE a.retired_at IS NULL AND b.retired_at IS NULL
		ORDER BY r.rowid`)
	if err != nil {
		return nil, fmt.Errorf("query skill requires: %w", err)
	}
	defer req.Close()
	for req.Next() {
		var a, b string
		if err := req.Scan(&a, &b); err != nil {
			return nil, err
		}
		if i, ok := index[a]; ok {
			out[i].Requires = append(out[i].Requires, b)
		}
	}
	return out, req.Err()
}

// SkillExists reports whether slug names a live skill.
func (db *DB) SkillExists(ctx context.Context, slug string) (bool, error) {
	var n int
	if err := db.QueryRowContext(ctx,
		`SELECT count(*) FROM skills WHERE slug = ? AND retired_at IS NULL`, slug).Scan(&n); err != nil {
		return false, fmt.Errorf("find skill %q: %w", slug, err)
	}
	return n > 0, nil
}

// ItemSkillTags returns every item's skills, primary first.
func (db *DB) ItemSkillTags(ctx context.Context) (map[skills.ItemRef][]string, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT i.item_type, i.item_id, s.slug
		FROM item_skills i JOIN skills s ON s.id = i.skill_id
		WHERE s.retired_at IS NULL
		ORDER BY i.item_type, i.item_id, i.rank`)
	if err != nil {
		return nil, fmt.Errorf("query item skills: %w", err)
	}
	defer rows.Close()
	out := map[skills.ItemRef][]string{}
	for rows.Next() {
		var ref skills.ItemRef
		var slug string
		if err := rows.Scan(&ref.Type, &ref.ID, &slug); err != nil {
			return nil, err
		}
		out[ref] = append(out[ref], slug)
	}
	return out, rows.Err()
}

// FirstTries returns the first try at each step — the same basis every other
// accuracy figure uses — for items that carry at least one skill tag. A word
// picked, built and typed is three tries, each weighed by its stage in the model.
func (db *DB) FirstTries(ctx context.Context) ([]skills.Attempt, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT a.session_id, a.item_type, a.item_id, a.stage, a.correct, a.created_at
		FROM first_tries a
		WHERE EXISTS (SELECT 1 FROM item_skills i WHERE i.item_type = a.item_type AND i.item_id = a.item_id)
		ORDER BY a.id`)
	if err != nil {
		return nil, fmt.Errorf("query attempts: %w", err)
	}
	defer rows.Close()
	var out []skills.Attempt
	for rows.Next() {
		var a skills.Attempt
		var at string
		if err := rows.Scan(&a.Session, &a.ItemType, &a.ItemID, &a.Stage, &a.Correct, &at); err != nil {
			return nil, err
		}
		t, err := time.Parse(time.RFC3339Nano, at)
		if err != nil {
			return nil, fmt.Errorf("attempt time %q: %w", at, err)
		}
		a.At = t
		out = append(out, a)
	}
	return out, rows.Err()
}

// SkillItem is one study item tagged with a skill, enough to link to it.
type SkillItem struct {
	ItemType  string `json:"itemType"`
	ItemID    int64  `json:"itemId"`
	ChapterID int64  `json:"chapterId"`
	// Text is the vocab word, exercise prompt or question.
	Text    string     `json:"text"`
	Primary bool       `json:"primary"`
	Record  ItemRecord `json:"record"`
}

// SkillItems lists the live items tagged with a skill, primary-tagged first.
func (db *DB) SkillItems(ctx context.Context, slug string) ([]SkillItem, error) {
	records, err := db.ItemRecords(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := db.QueryContext(ctx, `
		SELECT i.item_type, i.item_id, i.rank = 0,
		       COALESCE(v.chapter_id, e.chapter_id, p.chapter_id),
		       COALESCE(v.korean, e.prompt, pq.q)
		FROM item_skills i
		JOIN skills s ON s.id = i.skill_id
		LEFT JOIN vocab v ON i.item_type = 'vocab' AND v.id = i.item_id AND v.retired_at IS NULL
		LEFT JOIN exercises e ON i.item_type = 'exercise' AND e.id = i.item_id AND e.retired_at IS NULL
		LEFT JOIN passage_questions pq ON i.item_type = 'passage_question' AND pq.id = i.item_id AND pq.retired_at IS NULL
		LEFT JOIN passages p ON p.id = pq.passage_id
		WHERE s.slug = ? AND s.retired_at IS NULL
		  AND COALESCE(v.id, e.id, pq.id) IS NOT NULL
		ORDER BY i.rank > 0, i.item_type, i.item_id`, slug)
	if err != nil {
		return nil, fmt.Errorf("query skill items: %w", err)
	}
	defer rows.Close()
	out := []SkillItem{}
	for rows.Next() {
		var it SkillItem
		if err := rows.Scan(&it.ItemType, &it.ItemID, &it.Primary, &it.ChapterID, &it.Text); err != nil {
			return nil, err
		}
		it.Record = records[skills.ItemRef{Type: it.ItemType, ID: it.ItemID}]
		out = append(out, it)
	}
	return out, rows.Err()
}

// ListeningTexts returns what the live listening drills play.
func (db *DB) ListeningTexts(ctx context.Context) ([]string, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT DISTINCT json_extract(NULLIF(e.payload_json, ''), '$.speak') AS speak
		FROM exercises e JOIN chapters c ON c.id = e.chapter_id
		WHERE e.retired_at IS NULL AND c.retired_at IS NULL AND speak <> ''`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var s string
		if err := rows.Scan(&s); err != nil {
			return nil, err
		}
		out = append(out, s)
	}
	return out, rows.Err()
}
