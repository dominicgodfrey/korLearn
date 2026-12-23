package store

import (
	"context"
	"encoding/json"
	"fmt"

	"github.com/dominicgodfrey/korLearn/internal/skills"
)

// ModeSkillPractice is a session drilling chosen skills across chapters. Like
// review, it belongs to no chapter.
const ModeSkillPractice = "skill_practice"

// ItemRecord is how an item has gone, counted in first tries like every other
// figure.
type ItemRecord struct {
	Attempts int `json:"attempts"`
	Correct  int `json:"correct"`
	// LastCorrect is whether the latest session with the item got every step
	// right first try, so a word picked right but misspelled reads as missed.
	// Null for an item never attempted.
	LastCorrect *bool   `json:"lastCorrect"`
	LastAt      *string `json:"lastAt"`
}

// PracticeItem is one study item, carrying what the client needs to drill it.
// Exercises arrive as they are authored; a vocab item is drilled as typed
// recall, English shown and Korean answered.
type PracticeItem struct {
	ItemType  string   `json:"itemType"`
	ItemID    int64    `json:"itemId"`
	ChapterID int64    `json:"chapterId"`
	Kind      string   `json:"kind"`
	Prompt    string   `json:"prompt"`
	Answer    []string `json:"answer"`
	// Accept is what else is right for a word, beside its headword.
	Accept  []string        `json:"accept"`
	Payload json.RawMessage `json:"payload"`
	// English is what a fill-in-the-blank sentence means. Empty for a word,
	// whose English is the prompt.
	English string `json:"english"`
	// Primary is whether the skill it was asked for is what it is there to test.
	Primary bool `json:"primary"`
}

// Ref names the item, as its record is found by.
func (p PracticeItem) Ref() skills.ItemRef { return skills.ItemRef{Type: p.ItemType, ID: p.ItemID} }

// ItemRecords returns how every item answered so far has gone, over all its
// sessions. SQLite takes a bare column beside MAX from the row that holds the
// maximum, so what is read of the last one is about the latest session.
//
// Speak sessions are left out, as they are from scores. A record says what to
// ask again in writing, and how a word sounded to the one who said it is no
// answer to that.
func (db *DB) ItemRecords(ctx context.Context) (map[skills.ItemRef]ItemRecord, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT r.item_type, r.item_id, r.n, r.ok, r.last_ok, a.created_at
		FROM (
			SELECT item_type, item_id, SUM(tries) AS n, SUM(correct) AS ok,
			       MAX(last_id) AS last_id, correct = tries AS last_ok
			FROM item_results
			WHERE session_id NOT IN (SELECT id FROM sessions WHERE mode = ?)
			GROUP BY item_type, item_id
		) r
		JOIN attempts a ON a.id = r.last_id`, ModeSpeak)
	if err != nil {
		return nil, fmt.Errorf("query item records: %w", err)
	}
	defer rows.Close()
	out := map[skills.ItemRef]ItemRecord{}
	for rows.Next() {
		var ref skills.ItemRef
		var r ItemRecord
		if err := rows.Scan(&ref.Type, &ref.ID, &r.Attempts, &r.Correct, &r.LastCorrect, &r.LastAt); err != nil {
			return nil, err
		}
		out[ref] = r
	}
	return out, rows.Err()
}

// SkillPracticeItems returns every live exercise and vocab item tagged with a
// skill. Passage questions are left out: they need the passage and a grader, and
// the comprehension module already does that.
func (db *DB) SkillPracticeItems(ctx context.Context, slug string) ([]PracticeItem, error) {
	return db.practiceItems(ctx, `
		SELECT i.item_type, i.item_id, i.rank = 0,
		       COALESCE(e.chapter_id, v.chapter_id),
		       COALESCE(e.kind, 'recall'),
		       COALESCE(e.prompt, v.english_json),
		       COALESCE(e.answer_json, json_array(v.korean)),
		       COALESCE(v.accept_json, '[]'),
		       COALESCE(e.payload_json, ''),
		       COALESCE(e.english, '')
		FROM item_skills i
		JOIN skills s ON s.id = i.skill_id
		LEFT JOIN exercises e ON i.item_type = 'exercise' AND e.id = i.item_id AND e.retired_at IS NULL
		LEFT JOIN vocab v ON i.item_type = 'vocab' AND v.id = i.item_id AND v.retired_at IS NULL
		WHERE s.slug = ? AND s.retired_at IS NULL
		  AND i.item_type IN ('exercise', 'vocab')
		  AND COALESCE(e.id, v.id) IS NOT NULL
		ORDER BY i.rank > 0, i.item_type, i.item_id`, slug)
}

// exercisesByID returns the live exercises among ids, as practice asks them.
func (db *DB) exercisesByID(ctx context.Context, ids []int64) ([]PracticeItem, error) {
	list, err := json.Marshal(ids)
	if err != nil {
		return nil, err
	}
	return db.practiceItems(ctx, `
		SELECT 'exercise', id, 1, chapter_id, kind, prompt, answer_json, '[]', payload_json, english
		FROM exercises
		WHERE retired_at IS NULL AND id IN (SELECT value FROM json_each(?))`, string(list))
}

// practiceItems reads the columns of a PracticeItem, in its order.
func (db *DB) practiceItems(ctx context.Context, query string, arg any) ([]PracticeItem, error) {
	rows, err := db.QueryContext(ctx, query, arg)
	if err != nil {
		return nil, fmt.Errorf("query practice items: %w", err)
	}
	defer rows.Close()

	out := []PracticeItem{}
	for rows.Next() {
		var (
			p                       PracticeItem
			answer, accept, payload string
		)
		if err := rows.Scan(&p.ItemType, &p.ItemID, &p.Primary, &p.ChapterID, &p.Kind, &p.Prompt,
			&answer, &accept, &payload, &p.English); err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(answer), &p.Answer); err != nil {
			return nil, fmt.Errorf("%s %d: bad answer: %w", p.ItemType, p.ItemID, err)
		}
		if err := json.Unmarshal([]byte(accept), &p.Accept); err != nil {
			return nil, fmt.Errorf("%s %d: bad accept: %w", p.ItemType, p.ItemID, err)
		}
		if p.ItemType == "vocab" {
			// The prompt column held the English glosses as JSON.
			var glosses []string
			if err := json.Unmarshal([]byte(p.Prompt), &glosses); err != nil {
				return nil, fmt.Errorf("vocab %d: bad english: %w", p.ItemID, err)
			}
			p.Prompt = joinGlosses(glosses)
		}
		if payload == "" {
			payload = "null"
		}
		p.Payload = json.RawMessage(payload)
		out = append(out, p)
	}
	return out, rows.Err()
}

func joinGlosses(gs []string) string {
	out := ""
	for i, g := range gs {
		if i > 0 {
			out += "; "
		}
		out += g
	}
	return out
}

// DrillableSkills returns the live skills that practice has something for: an
// exercise or a word. Passage questions are not drilled there, and without audio
// neither is what has to be heard.
func (db *DB) DrillableSkills(ctx context.Context, audio bool) (map[string]bool, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT DISTINCT s.slug
		FROM item_skills i JOIN skills s ON s.id = i.skill_id
		WHERE s.retired_at IS NULL AND (
		      (i.item_type = 'vocab' AND i.item_id IN (SELECT id FROM vocab WHERE retired_at IS NULL))
		   OR (i.item_type = 'exercise' AND i.item_id IN (SELECT id FROM exercises WHERE retired_at IS NULL AND (? OR NOT `+soundSQL+`))))`, audio)
	if err != nil {
		return nil, fmt.Errorf("query drillable skills: %w", err)
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var slug string
		if err := rows.Scan(&slug); err != nil {
			return nil, err
		}
		out[slug] = true
	}
	return out, rows.Err()
}
