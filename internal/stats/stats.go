// Package stats derives every number the dashboard shows from the attempts
// table and nothing else.
//
// Nothing here is stored or incrementally maintained. attempts is append-only,
// so each of these is a pure function of it — which means no counter can drift
// out of sync, and a metric can be redefined later by changing one query rather
// than by backfilling a table.
//
// Every accuracy here is over first tries, one per step (item and stage) per
// session, read from the views in store's migration 008. A session's own score
// comes from the same views, so the dashboard and the end-of-session screen can
// never disagree. Re-drilling within a session changes none of these figures.
package stats

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/store"
)

type Stats struct {
	db *store.DB
	// loc is the zone calendar days are counted in. Timestamps are stored in
	// UTC, but "the day I practised" is a local idea: evening study in New York
	// is already tomorrow in UTC, and bucketing it there would put it in a cell
	// the dashboard does not draw yet. A field rather than time.Local read at
	// call time, so tests can pin a zone without depending on the machine's.
	loc *time.Location
}

func New(db *store.DB) *Stats {
	return &Stats{db: db, loc: time.Local}
}

// ChapterGrade is the headline per-chapter figure: how you have done over time,
// and the best you have ever done.
type ChapterGrade struct {
	ChapterID int64  `json:"chapterId"`
	Position  int    `json:"position"`
	Title     string `json:"title"`
	Sessions  int    `json:"sessions"`
	// AverageScore and BestScore are null until a session has been completed.
	AverageScore  *float64 `json:"averageScore"`
	BestScore     *float64 `json:"bestScore"`
	LastStudiedAt *string  `json:"lastStudiedAt"`
	DeadlineAt    *string  `json:"deadlineAt"`
}

// ChapterGrades returns one row per live chapter, including chapters never
// studied — a dashboard that hides them would hide exactly the ones needing
// attention.
//
// It averages the score already stored on each session rather than recomputing
// from attempts, so these figures agree with what each session reported at the
// time by construction.
func (s *Stats) ChapterGrades(ctx context.Context) ([]ChapterGrade, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT c.id, c.position, c.title, c.deadline_at,
		       COUNT(s.id),
		       AVG(s.score),
		       MAX(s.score),
		       MAX(s.ended_at)
		FROM chapters c
		LEFT JOIN sessions s
		       ON s.chapter_id = c.id AND s.ended_at IS NOT NULL AND s.score IS NOT NULL
		WHERE c.retired_at IS NULL
		GROUP BY c.id
		ORDER BY c.position`)
	if err != nil {
		return nil, fmt.Errorf("chapter grades: %w", err)
	}
	defer rows.Close()

	grades := []ChapterGrade{}
	for rows.Next() {
		var g ChapterGrade
		if err := rows.Scan(&g.ChapterID, &g.Position, &g.Title, &g.DeadlineAt,
			&g.Sessions, &g.AverageScore, &g.BestScore, &g.LastStudiedAt); err != nil {
			return nil, err
		}
		grades = append(grades, g)
	}
	return grades, rows.Err()
}

// TrendPoint is one completed session, for the per-chapter trend chart.
type TrendPoint struct {
	SessionID int64   `json:"sessionId"`
	Mode      string  `json:"mode"`
	EndedAt   string  `json:"endedAt"`
	Score     float64 `json:"score"`
}

// ChapterTrend returns completed sessions oldest first, so the chart reads
// left to right without the client having to sort.
func (s *Stats) ChapterTrend(ctx context.Context, chapterID int64) ([]TrendPoint, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, mode, ended_at, score
		FROM sessions
		WHERE chapter_id = ? AND ended_at IS NOT NULL AND score IS NOT NULL
		ORDER BY ended_at`, chapterID)
	if err != nil {
		return nil, fmt.Errorf("chapter trend: %w", err)
	}
	defer rows.Close()

	points := []TrendPoint{}
	for rows.Next() {
		var p TrendPoint
		if err := rows.Scan(&p.SessionID, &p.Mode, &p.EndedAt, &p.Score); err != nil {
			return nil, err
		}
		points = append(points, p)
	}
	return points, rows.Err()
}

// WeakItem is one thing you keep getting wrong.
type WeakItem struct {
	ItemType string `json:"itemType"`
	ItemID   int64  `json:"itemId"`
	// Label is the Korean text or exercise prompt, so the UI needs no second
	// lookup to render the row.
	Label     string `json:"label"`
	ChapterID int64  `json:"chapterId"`
	// Attempts counts first tries: two for a word picked and then typed.
	Attempts     int     `json:"attempts"`
	Correct      int     `json:"correct"`
	Accuracy     float64 `json:"accuracy"`
	LastMissedAt *string `json:"lastMissedAt"`
}

// WeakItems ranks live content by first-try accuracy, worst first.
//
// This feeds the dashboard table and the on-demand "trouble spots" playlist. It
// never reorders a session by itself: the plan is explicit that the user always
// chooses what to study, so this is only ever a suggestion.
//
// Retired content is excluded — it cannot be studied, so listing it as a
// weakness would be advice you cannot act on. That includes content whose
// chapter was retired, which is checked here as well as by the loader so the
// ranking does not depend on the two staying in step.
//
// Only items missed at least once are returned. An item answered right every
// time is not a weakness, and padding a short list with 100% rows tells the
// user their strongest words are the ones to drill.
func (s *Stats) WeakItems(ctx context.Context, limit int) ([]WeakItem, error) {
	if limit <= 0 {
		limit = 20
	}
	// A passage question is labelled by the question, not by the passage it
	// belongs to: "you keep missing this question" is actionable and "you keep
	// missing this passage" is not. The chapter still comes from the passage,
	// which is the row that has one.
	//
	// A pattern said out loud is not listed. There is no drill to send you to,
	// and its skill already carries what was marked.
	rows, err := s.db.QueryContext(ctx, `
		SELECT f.item_type, f.item_id,
		       COALESCE(v.korean, e.prompt, q.q, '') AS label,
		       COALESCE(v.chapter_id, e.chapter_id, p.chapter_id, 0) AS chapter_id,
		       COUNT(*)      AS attempts,
		       SUM(f.correct) AS correct,
		       MAX(CASE WHEN f.correct = 0 THEN f.created_at END) AS last_missed
		FROM first_tries f
		LEFT JOIN vocab             v ON f.item_type = 'vocab'            AND v.id = f.item_id
		LEFT JOIN exercises         e ON f.item_type = 'exercise'         AND e.id = f.item_id
		LEFT JOIN passage_questions q ON f.item_type = 'passage_question' AND q.id = f.item_id
		LEFT JOIN passages          p ON p.id = q.passage_id
		JOIN chapters c ON c.id = COALESCE(v.chapter_id, e.chapter_id, p.chapter_id)
		WHERE COALESCE(v.retired_at, e.retired_at, q.retired_at, p.retired_at, c.retired_at) IS NULL
		GROUP BY f.item_type, f.item_id
		HAVING SUM(f.correct) < COUNT(*)
		ORDER BY (CAST(SUM(f.correct) AS REAL) / COUNT(*)) ASC, COUNT(*) DESC
		LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("weak items: %w", err)
	}
	defer rows.Close()

	items := []WeakItem{}
	for rows.Next() {
		var w WeakItem
		if err := rows.Scan(&w.ItemType, &w.ItemID, &w.Label, &w.ChapterID,
			&w.Attempts, &w.Correct, &w.LastMissedAt); err != nil {
			return nil, err
		}
		if w.Attempts > 0 {
			w.Accuracy = float64(w.Correct) / float64(w.Attempts)
		}
		items = append(items, w)
	}
	return items, rows.Err()
}

// WeakGrammarPoint aggregates errors by grammar point, which is what turns a
// list of missed items into "you keep missing 을/를".
type WeakGrammarPoint struct {
	GrammarPointID int64   `json:"grammarPointId"`
	Slug           string  `json:"slug"`
	Title          string  `json:"title"`
	Attempts       int     `json:"attempts"`
	Correct        int     `json:"correct"`
	Accuracy       float64 `json:"accuracy"`
}

// WeakGrammarPoints ranks grammar points by first-try accuracy on their
// exercises, worst first. Like WeakItems, it lists only points missed at least
// once and only points in live chapters.
//
// A retired exercise still counts toward its point: rewording a drill retires
// the old row, and the misses recorded against it were still misses of that
// grammar.
func (s *Stats) WeakGrammarPoints(ctx context.Context, limit int) ([]WeakGrammarPoint, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT g.id, g.slug, g.title, COUNT(*), SUM(f.correct)
		FROM first_tries f
		JOIN exercises      e ON f.item_type = 'exercise' AND e.id = f.item_id
		JOIN grammar_points g ON g.id = e.grammar_point_id
		JOIN chapters       c ON c.id = g.chapter_id
		WHERE g.retired_at IS NULL AND c.retired_at IS NULL
		GROUP BY g.id
		HAVING SUM(f.correct) < COUNT(*)
		ORDER BY (CAST(SUM(f.correct) AS REAL) / COUNT(*)) ASC, COUNT(*) DESC
		LIMIT ?`, limit)
	if err != nil {
		return nil, fmt.Errorf("weak grammar points: %w", err)
	}
	defer rows.Close()

	points := []WeakGrammarPoint{}
	for rows.Next() {
		var p WeakGrammarPoint
		if err := rows.Scan(&p.GrammarPointID, &p.Slug, &p.Title, &p.Attempts, &p.Correct); err != nil {
			return nil, err
		}
		if p.Attempts > 0 {
			p.Accuracy = float64(p.Correct) / float64(p.Attempts)
		}
		points = append(points, p)
	}
	return points, rows.Err()
}

// CalendarDay is one cell of the contribution-style heatmap.
//
// Attempts counts everything done that day, including re-drills, because heat
// should reflect effort. Accuracy deliberately does not: it is the mean over
// Items of how each went on its first tries, which is how a session is scored,
// so a day's accuracy cannot disagree with the sessions that made it up.
type CalendarDay struct {
	Day      string `json:"day"`
	Sessions int    `json:"sessions"`
	// NewSessions leaves out a session carried over from the day before, so
	// adding days up counts one that crossed midnight once.
	NewSessions int `json:"newSessions"`
	Attempts    int `json:"attempts"`
	// Items is the number of items tried in each session, which is what Accuracy
	// is over.
	Items int `json:"items"`
	// Correct adds up the items' results. A word picked right but misspelled is
	// half right, so it need not be a whole number.
	Correct  float64 `json:"correct"`
	Accuracy float64 `json:"accuracy"`
}

// Calendar aggregates practice by day. from and to are inclusive YYYY-MM-DD
// bounds; either may be empty for an open end.
//
// Days are local days in s.loc, not UTC days. SQLite's date(x, 'localtime')
// would do the same in SQL, but it asks the C library for the zone, which
// neither follows time.Local nor can be pinned by a test. So rows are read in
// UTC and bucketed here; the dashboard's history is at most tens of thousands
// of attempts, which is a few milliseconds of Go.
//
// Days with no practice are absent rather than zero-filled: the range the UI
// wants to draw is a display concern, and filling here would mean guessing it.
func (s *Stats) Calendar(ctx context.Context, from, to string) ([]CalendarDay, error) {
	loc := s.loc
	if loc == nil {
		loc = time.UTC
	}

	// Narrow the scan in SQL where the bounds parse. A local day spans at most
	// a UTC day either side of itself (offsets run from -12h to +14h), so
	// widening by a day on each end can only over-read; the exact cut is made
	// after bucketing, below.
	lo, hi := "", ""
	if d, err := time.Parse(time.DateOnly, from); err == nil {
		lo = d.AddDate(0, 0, -1).Format(time.DateOnly)
	}
	if d, err := time.Parse(time.DateOnly, to); err == nil {
		hi = d.AddDate(0, 0, 2).Format(time.DateOnly)
	}

	// first marks the attempts every accuracy figure is computed over.
	rows, err := s.db.QueryContext(ctx, `
		SELECT a.created_at, a.session_id, a.item_type, a.item_id, a.correct,
		       a.id IN (SELECT id FROM first_tries) AS first
		FROM attempts a
		WHERE (? = '' OR a.created_at >= ?)
		  AND (? = '' OR a.created_at < ?)
		ORDER BY a.created_at`, lo, lo, hi, hi)
	if err != nil {
		return nil, fmt.Errorf("calendar: %w", err)
	}
	defer rows.Close()

	type item struct {
		session int64
		kind    string
		id      int64
	}
	type result struct{ tries, right int }
	type bucket struct {
		day      CalendarDay
		sessions map[int64]struct{}
		items    map[item]result
	}
	var order []string
	buckets := map[string]*bucket{}
	seen := map[int64]struct{}{}
	for rows.Next() {
		var (
			createdAt string
			sessionID int64
			itemType  string
			itemID    int64
			correct   bool
			first     bool
		)
		if err := rows.Scan(&createdAt, &sessionID, &itemType, &itemID, &correct, &first); err != nil {
			return nil, err
		}
		at, err := time.Parse(time.RFC3339Nano, createdAt)
		if err != nil {
			return nil, fmt.Errorf("calendar: attempt timestamp %q: %w", createdAt, err)
		}
		day := at.In(loc).Format(time.DateOnly)
		// The same string comparison the bounds have always had, now applied
		// to the local day rather than the UTC one.
		if (from != "" && day < from) || (to != "" && day > to) {
			continue
		}

		b := buckets[day]
		if b == nil {
			b = &bucket{day: CalendarDay{Day: day}, sessions: map[int64]struct{}{}, items: map[item]result{}}
			buckets[day] = b
			order = append(order, day)
		}
		b.sessions[sessionID] = struct{}{}
		if _, ok := seen[sessionID]; !ok {
			seen[sessionID] = struct{}{}
			b.day.NewSessions++
		}
		b.day.Attempts++
		if first {
			it := item{sessionID, itemType, itemID}
			r := b.items[it]
			r.tries++
			if correct {
				r.right++
			}
			b.items[it] = r
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	// Rows arrive in UTC order, which is already day order in any ordinary
	// zone. Sorting anyway costs nothing and does not lean on that.
	slices.Sort(order)
	days := make([]CalendarDay, 0, len(order))
	for _, day := range order {
		b := buckets[day]
		b.day.Sessions = len(b.sessions)
		b.day.Items = len(b.items)
		for _, r := range b.items {
			b.day.Correct += float64(r.right) / float64(r.tries)
		}
		if b.day.Items > 0 {
			b.day.Accuracy = b.day.Correct / float64(b.day.Items)
		}
		days = append(days, b.day)
	}
	return days, nil
}
