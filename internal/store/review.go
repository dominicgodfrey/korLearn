package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/review"
	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/skills"
)

// ReviewTries returns every answer about a word or a pattern the content still
// has, oldest first: what the review schedule is worked out from. Later tries are
// included because the first time a word is typed right may be one of them.
// Saying a word is left out: how it sounded says nothing about whether it can be
// written.
func (db *DB) ReviewTries(ctx context.Context) ([]review.Try, error) {
	exercises, err := db.patternExercises(ctx)
	if err != nil {
		return nil, err
	}
	pattern := map[int64]review.Item{}
	for _, list := range exercises {
		for _, e := range list {
			pattern[e.id] = e.pattern
		}
	}
	rows, err := db.QueryContext(ctx, `
		SELECT a.item_type, a.item_id, a.stage = ?, s.chapter_id IS NOT NULL,
		       a.id IN (SELECT id FROM first_tries), a.correct, a.created_at
		FROM attempts a
		JOIN sessions s ON s.id = a.session_id
		WHERE a.stage <> ? AND (a.item_type = ? OR a.item_type = ? AND a.item_id IN (
			SELECT v.id FROM vocab v JOIN chapters c ON c.id = v.chapter_id
			WHERE v.retired_at IS NULL AND c.retired_at IS NULL))
		ORDER BY a.id`, StageTyped, StageSpoken, ItemExercise, ItemVocab)
	if err != nil {
		return nil, fmt.Errorf("query review tries: %w", err)
	}
	defer rows.Close()
	var out []review.Try
	for rows.Next() {
		var t review.Try
		var kind, at string
		var id int64
		if err := rows.Scan(&kind, &id, &t.Typed, &t.InLesson, &t.First, &t.Correct, &at); err != nil {
			return nil, err
		}
		t.Item = review.Item{Kind: review.Word, ID: id}
		if kind == ItemExercise {
			var ok bool
			if t.Item, ok = pattern[id]; !ok {
				continue
			}
		}
		if t.At, err = time.Parse(time.RFC3339Nano, at); err != nil {
			return nil, fmt.Errorf("attempt time %q: %w", at, err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// patternExercise is one exercise of a pattern.
type patternExercise struct {
	id      int64
	pattern review.Item
	// askable is whether a review can ask it: the content still has it, and it
	// needs no sound, which not every place to study has.
	askable bool
}

// patternExercises lists the exercises of every pattern a review can ask about,
// the one to ask next first: a whole sentence to write if there is one, and of
// several the one seen longest ago.
//
// A pattern is the exercise's grammar point, or the skill it is there for where
// it has no point. What is told apart by ear belongs to the listen step, and a
// set of words comes back word by word.
func (db *DB) patternExercises(ctx context.Context) (map[review.Item][]patternExercise, error) {
	rows, err := db.QueryContext(ctx, `
		WITH ex AS (
			SELECT id, grammar_point_id, kind, ord, retired_at, `+byEarSQL+` AS by_ear,
			       `+soundSQL+` AS sound
			FROM exercises
		), main AS (
			SELECT i.item_id, s.id, s.slug FROM item_skills i JOIN skills s ON s.id = i.skill_id
			WHERE i.item_type = 'exercise' AND i.rank = 0 AND s.retired_at IS NULL AND s.kind <> 'vocab'
		)
		SELECT ex.id, g.id, main.id, ex.retired_at IS NULL AND NOT ex.sound
		FROM ex
		LEFT JOIN main ON main.item_id = ex.id
		LEFT JOIN grammar_points g ON g.retired_at IS NULL AND g.id = COALESCE(ex.grammar_point_id,
			(SELECT MIN(p.id) FROM grammar_points p WHERE p.slug = main.slug AND p.retired_at IS NULL))
		WHERE NOT ex.by_ear AND COALESCE(g.id, main.id) IS NOT NULL
		ORDER BY ex.kind <> ?,
		         (SELECT MAX(a.id) FROM attempts a WHERE a.item_type = 'exercise' AND a.item_id = ex.id),
		         ex.ord, ex.id`, seed.KindSentence)
	if err != nil {
		return nil, fmt.Errorf("query pattern exercises: %w", err)
	}
	defer rows.Close()
	out := map[review.Item][]patternExercise{}
	askable := map[review.Item]bool{}
	for rows.Next() {
		var e patternExercise
		var point, skill *int64
		if err := rows.Scan(&e.id, &point, &skill, &e.askable); err != nil {
			return nil, err
		}
		if point != nil {
			e.pattern = review.Item{Kind: review.Point, ID: *point}
		} else {
			e.pattern = review.Item{Kind: review.Skill, ID: *skill}
		}
		out[e.pattern] = append(out[e.pattern], e)
		askable[e.pattern] = askable[e.pattern] || e.askable
	}
	for pattern := range out {
		if !askable[pattern] {
			delete(out, pattern)
		}
	}
	return out, rows.Err()
}

// ReviewQuestion is one thing a review asks: a word to type, or an exercise.
type ReviewQuestion struct {
	Word     *VocabItem    `json:"word,omitempty"`
	Exercise *PracticeItem `json:"exercise,omitempty"`
}

// ReviewQuestions returns what a review asks about each item, in order: the word
// itself, or one exercise of the pattern.
func (db *DB) ReviewQuestions(ctx context.Context, items []review.Item) ([]ReviewQuestion, error) {
	exercises, err := db.patternExercises(ctx)
	if err != nil {
		return nil, err
	}
	refs := make([]skills.ItemRef, 0, len(items))
	for _, item := range items {
		if !item.IsPattern() {
			refs = append(refs, skills.ItemRef{Type: ItemVocab, ID: item.ID})
			continue
		}
		for _, e := range exercises[item] {
			if e.askable {
				refs = append(refs, skills.ItemRef{Type: ItemExercise, ID: e.id})
				break
			}
		}
	}
	return db.ReviewItems(ctx, refs)
}

// ReviewItems reads the questions named, in that order. One that has left the
// content since is left out.
func (db *DB) ReviewItems(ctx context.Context, refs []skills.ItemRef) ([]ReviewQuestion, error) {
	ids := map[string][]int64{}
	for _, r := range refs {
		ids[r.Type] = append(ids[r.Type], r.ID)
	}
	words, err := db.Words(ctx, ids[ItemVocab])
	if err != nil {
		return nil, err
	}
	exercises, err := db.exercisesByID(ctx, ids[ItemExercise])
	if err != nil {
		return nil, err
	}
	found := make(map[skills.ItemRef]ReviewQuestion, len(refs))
	for _, w := range words {
		found[skills.ItemRef{Type: ItemVocab, ID: w.ID}] = ReviewQuestion{Word: &w}
	}
	for _, e := range exercises {
		found[skills.ItemRef{Type: ItemExercise, ID: e.ItemID}] = ReviewQuestion{Exercise: &e}
	}
	out := make([]ReviewQuestion, 0, len(refs))
	for _, r := range refs {
		if q, ok := found[r]; ok {
			out = append(out, q)
			delete(found, r)
		}
	}
	return out, nil
}

// LastChapter returns the live chapter most recently studied, or nil if there
// is none. Review and practice belong to no chapter and do not count.
func (db *DB) LastChapter(ctx context.Context) (*int64, error) {
	var id int64
	err := db.QueryRowContext(ctx, `
		SELECT c.id
		FROM attempts a
		JOIN sessions s ON s.id = a.session_id
		JOIN chapters c ON c.id = s.chapter_id
		WHERE c.retired_at IS NULL
		ORDER BY a.id DESC
		LIMIT 1`).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("find last chapter: %w", err)
	}
	return &id, nil
}

// LastReview returns when a review with anything answered in it was last
// finished, or nil if none ever was.
func (db *DB) LastReview(ctx context.Context) (*string, error) {
	var at *string
	if err := db.QueryRowContext(ctx, `
		SELECT MAX(ended_at) FROM sessions
		WHERE mode = ? AND score IS NOT NULL`, ModeReview).Scan(&at); err != nil {
		return nil, fmt.Errorf("find last review: %w", err)
	}
	return at, nil
}
