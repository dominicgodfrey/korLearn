package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/review"
)

// WordTries returns every answer about a word the content still has, oldest
// first: what the review schedule is worked out from. Later tries are included
// because the first time a word is typed right may be one of them. Saying a word
// is left out: how it sounded says nothing about whether it can be written.
func (db *DB) WordTries(ctx context.Context) ([]review.Try, error) {
	rows, err := db.QueryContext(ctx, `
		SELECT a.item_id, a.stage = ?, a.id IN (SELECT id FROM first_tries), a.correct, a.created_at
		FROM attempts a
		JOIN vocab v ON v.id = a.item_id
		JOIN chapters c ON c.id = v.chapter_id
		WHERE a.item_type = ? AND a.stage <> ? AND v.retired_at IS NULL AND c.retired_at IS NULL
		ORDER BY a.id`, StageTyped, ItemVocab, StageSpoken)
	if err != nil {
		return nil, fmt.Errorf("query word tries: %w", err)
	}
	defer rows.Close()
	var out []review.Try
	for rows.Next() {
		var t review.Try
		var at string
		if err := rows.Scan(&t.Word, &t.Typed, &t.First, &t.Correct, &at); err != nil {
			return nil, err
		}
		if t.At, err = time.Parse(time.RFC3339Nano, at); err != nil {
			return nil, fmt.Errorf("attempt time %q: %w", at, err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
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
