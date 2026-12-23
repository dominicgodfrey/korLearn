package stats

import (
	"context"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

// Can is what the learner can do in Korean by now, newest first in each list.
//
// It is said in words and patterns rather than as a figure, so every entry has
// to be true of that very word. What counts, over first tries only:
//
//   - A word: the latest first try at it was right. One right answer is enough
//     to be listed and one miss takes it off again until it is next right.
//     Read looks at picking the meaning or turning the card, and also takes
//     writing the word or building it from tiles as proof, though a miss there
//     says nothing about reading. Write looks at typing it, and Hear at writing
//     down or picking out what was played.
//   - A pattern: its skill is solid, by the same estimate the diagnosis reads,
//     since a single right answer about a pattern can be luck, and nothing in it
//     was missed the last time. So nothing is ever listed here and as something to
//     fix at the same time. Grammar is something you write; the sounds of the
//     letters are something you read.
//   - Say: the latest go at saying a word or a pattern's sentence was marked good.
//     Nobody heard that but the learner, so it counts only once something else
//     about the same word or pattern has been answered right.
//
// The same word in two lessons is one word.
type Can struct {
	Read  []CanItem `json:"read"`
	Write []CanItem `json:"write"`
	Say   []CanItem `json:"say"`
	Hear  []CanItem `json:"hear"`
}

// CanItem is one word or pattern.
type CanItem struct {
	Text string `json:"text"`
	// New is whether today is the first day this was true.
	New bool `json:"new"`

	at time.Time
}

// heardMax keeps Hear to words and short sentences. A whole dialogue played for
// one question is not something the answer shows was understood.
const heardMax = 20

// Can works the lists out as of now.
func (s *Stats) Can(ctx context.Context, now time.Time) (Can, error) {
	loc := s.loc
	if loc == nil {
		loc = time.UTC
	}
	y, m, d := now.In(loc).Date()
	today := time.Date(y, m, d, 0, 0, 0, 0, loc)

	read, write, say, hear := newTally(), newTally(), newTally(), newTally()
	// The first right answer that was no mark of one's own voice, by the word or
	// the pattern it was about.
	shown := map[string]time.Time{}

	rows, err := s.db.QueryContext(ctx, `
		SELECT f.item_type, f.stage, f.correct, f.created_at,
		       COALESCE(v.korean, g.title, ''), COALESCE(v.korean, g.title, p.title, ''),
		       COALESCE(CASE WHEN v.say_json <> '' THEN json_extract(v.say_json, '$.korean') END, ''),
		       COALESCE(CASE WHEN e.payload_json <> '' THEN json_extract(e.payload_json, '$.speak') END, '')
		FROM first_tries f
		LEFT JOIN vocab          v ON f.item_type = 'vocab'         AND v.id = f.item_id AND v.retired_at IS NULL
		LEFT JOIN grammar_points g ON f.item_type = 'grammar_point' AND g.id = f.item_id AND g.retired_at IS NULL
		LEFT JOIN exercises      e ON f.item_type = 'exercise'      AND e.id = f.item_id AND e.retired_at IS NULL
		LEFT JOIN grammar_points p ON p.id = e.grammar_point_id AND p.retired_at IS NULL
		WHERE COALESCE(v.id, g.id, e.id) IS NOT NULL
		ORDER BY f.id`)
	if err != nil {
		return Can{}, fmt.Errorf("what you can do: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var (
			kind, stage, createdAt, text, about, said, heard string
			right                                            bool
		)
		if err := rows.Scan(&kind, &stage, &right, &createdAt, &text, &about, &said, &heard); err != nil {
			return Can{}, err
		}
		at, err := time.Parse(time.RFC3339Nano, createdAt)
		if err != nil {
			return Can{}, fmt.Errorf("what you can do: attempt timestamp %q: %w", createdAt, err)
		}
		if _, ok := shown[about]; !ok && right && stage != store.StageSpoken {
			shown[about] = at
		}
		switch {
		case heard != "":
			if utf8.RuneCountInString(heard) <= heardMax {
				hear.add(heard, right, at)
			}
		case text == "":
			// An exercise: it shows its pattern, which the estimate covers.
		case stage == store.StageSpoken:
			// 안녕하세요, not the dictionary's 안녕하다, is what was said.
			if said != "" {
				text = strings.TrimRight(said, ".?!")
			}
			say.add(text, right, at)
			say.words[text].about = about
		case kind != store.ItemVocab:
		case stage == store.StageTyped, stage == store.StageTiles:
			if stage == store.StageTyped {
				write.add(text, right, at)
			}
			if right {
				read.add(text, true, at)
			}
		default:
			read.add(text, right, at)
		}
	}
	if err := rows.Err(); err != nil {
		return Can{}, err
	}

	for _, w := range say.words {
		first, ok := shown[w.about]
		w.right = w.right && ok
		if first.After(w.first) {
			w.first = first
		}
	}

	solid, err := s.solidPatterns(ctx, now, today)
	if err != nil {
		return Can{}, err
	}
	return Can{
		Read:  newestFirst(append(read.items(today), solid[skills.KindScript]...)),
		Write: newestFirst(append(append(write.items(today), solid[skills.KindGrammar]...), solid[skills.KindForm]...)),
		Say:   newestFirst(say.items(today)),
		Hear:  newestFirst(hear.items(today)),
	}, nil
}

// solidPatterns is every skill that is solid now, with no miss still to put
// right, by kind. One is new when it was not so yet as the day began.
func (s *Stats) solidPatterns(ctx context.Context, now, today time.Time) (map[string][]CanItem, error) {
	list, err := s.db.Skills(ctx)
	if err != nil {
		return nil, err
	}
	tags, err := s.db.ItemSkillTags(ctx)
	if err != nil {
		return nil, err
	}
	tries, err := s.db.FirstTries(ctx)
	if err != nil {
		return nil, err
	}
	var before []skills.Attempt
	for _, t := range tries {
		if t.At.Before(today) {
			before = append(before, t)
		}
	}
	is := skills.Mastery(tries, tags, now)
	was := skills.Mastery(before, tags, today)

	out := map[string][]CanItem{}
	for _, sk := range list {
		e := is[sk.Slug]
		if !held(e) {
			continue
		}
		it := CanItem{Text: sk.Title, New: !held(was[sk.Slug]), at: *e.LastAt}
		if !it.New && !it.at.Before(today) {
			// Practiced again today, but not new: it goes after what is.
			it.at = today.Add(-time.Nanosecond)
		}
		out[sk.Kind] = append(out[sk.Kind], it)
	}
	return out, nil
}

// held is whether a pattern is one the learner has.
func held(e skills.Estimate) bool { return e.Status == skills.StatusSolid && !e.Unmended }

// tally follows how the tries at each word went.
type tally struct {
	order []string
	words map[string]*word
}

type word struct {
	right bool
	// first is when it was first right.
	first time.Time
	// about is the entry or the pattern it was said for.
	about string
}

func newTally() *tally { return &tally{words: map[string]*word{}} }

func (t *tally) add(text string, right bool, at time.Time) {
	w := t.words[text]
	if w == nil {
		w = &word{}
		t.words[text] = w
		t.order = append(t.order, text)
	}
	w.right = right
	if right && w.first.IsZero() {
		w.first = at
	}
}

func (t *tally) items(today time.Time) []CanItem {
	out := []CanItem{}
	for _, text := range t.order {
		if w := t.words[text]; w.right {
			out = append(out, CanItem{Text: text, New: !w.first.Before(today), at: w.first})
		}
	}
	return out
}

func newestFirst(items []CanItem) []CanItem {
	slices.SortStableFunc(items, func(a, b CanItem) int { return b.at.Compare(a.at) })
	return items
}
