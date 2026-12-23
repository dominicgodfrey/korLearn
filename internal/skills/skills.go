// Package skills is the skill map: every vocabulary set, grammar pattern and
// conjugation form the curriculum teaches, the "requires" links between them,
// and which study items exercise which skills.
//
// It exists so that a wrong answer can be traced to the thing that is actually
// missing. Getting "갔었는데" wrong is a miss on the double past, but if the
// same learner also misses 가도 되다 and 가니까, the shared cause is more likely
// the 어/아 stem form all three are built on. Lessons say what is taught; the
// skill map says what depends on what.
//
// Skill maps are separate files (skills.json) living beside the lessons they
// describe. A map can describe lessons in more than one content directory,
// which is how a private content pack can hang its own skills off skills
// declared in the public repo.
package skills

import (
	"errors"
	"fmt"
	"io/fs"
	"path"
	"slices"
	"strings"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

// SchemaVersion is the only skill map schema this binary understands.
const SchemaVersion = 1

// Skill kinds. A closed list, unlike vocab POS, because the UI groups by it and
// the diagnosis treats them differently (a vocab set is rarely anybody's root
// cause; a conjugation form very often is).
const (
	KindGrammar   = "grammar"   // a pattern: ~게 되다, ~(으)니까
	KindForm      = "form"      // a conjugation or morphology rule: 어/아 stem, ㅂ irregular
	KindVocab     = "vocab"     // a themed word set from one lesson
	KindListening = "listening" // understanding speech: dictation, listening comprehension
	KindScript    = "script"    // reading and writing Hangul: letters, blocks, sound changes
)

var kinds = []string{KindGrammar, KindForm, KindVocab, KindListening, KindScript}

// File is one skills.json.
type File struct {
	SchemaVersion int `json:"schemaVersion"`
	// Book is the default book for every skill in the file that names a
	// lesson but no book.
	Book   string  `json:"book,omitempty"`
	Skills []Skill `json:"skills"`
}

// Skill is one node of the map.
type Skill struct {
	// ID is global across every map loaded. When a lesson's grammar point has
	// the same id, the point's exercises are tagged with the skill implicitly.
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	Title   string `json:"title"`
	Summary string `json:"summary,omitempty"`
	// Book and Lesson place the skill where it is first taught. Both empty
	// means the skill belongs to no lesson (a form used everywhere); its
	// mastery then comes only from items tagged with it.
	Book   string `json:"book,omitempty"`
	Lesson int    `json:"lesson,omitempty"`
	// Requires names the skills this one is built on. Only direct
	// prerequisites: the diagnosis walks the closure itself.
	Requires []string `json:"requires,omitempty"`
	// Words lists the vocabulary a vocab skill covers, by its korean text in
	// the skill's lesson. Every listed word's flashcard attempts count toward
	// the skill.
	Words []string `json:"words,omitempty"`
	// Source says where in the book this was taken from (workbook page and
	// exercise), so a reviewer can check the claim. Free text.
	Source string `json:"source,omitempty"`
}

// Parse reads one skill map. name is used only in error messages.
func Parse(name string, data []byte) (File, error) {
	var f File
	if err := seed.DecodeStrict(data, &f); err != nil {
		return File{}, fmt.Errorf("%s: %w", name, err)
	}
	if f.SchemaVersion != SchemaVersion {
		return File{}, fmt.Errorf("%s: schemaVersion %d, want %d", name, f.SchemaVersion, SchemaVersion)
	}
	for i := range f.Skills {
		if f.Skills[i].Book == "" && f.Skills[i].Lesson != 0 {
			f.Skills[i].Book = f.Book
		}
		f.Skills[i].Book = seed.BookTitle(f.Skills[i].Book)
	}
	return f, nil
}

// LoadDir reads every skills.json under fsys, recursively.
func LoadDir(fsys fs.FS) ([]Skill, error) {
	var (
		out  []Skill
		errs []error
	)
	err := fs.WalkDir(fsys, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || !strings.EqualFold(path.Base(p), seed.SkillMapFile) {
			return nil
		}
		data, err := fs.ReadFile(fsys, p)
		if err != nil {
			errs = append(errs, err)
			return nil
		}
		f, err := Parse(p, data)
		if err != nil {
			errs = append(errs, err)
			return nil
		}
		out = append(out, f.Skills...)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, errors.Join(errs...)
}

// LoadDirs reads the skill maps of several content trees.
func LoadDirs(fsyss ...fs.FS) ([]Skill, error) {
	var all []Skill
	for _, fsys := range fsyss {
		s, err := LoadDir(fsys)
		if err != nil {
			return nil, err
		}
		all = append(all, s...)
	}
	return all, nil
}

// Item types, matching attempts.item_type.
const (
	ItemVocab           = "vocab"
	ItemExercise        = "exercise"
	ItemPassageQuestion = "passage_question"
	ItemGrammarPoint    = "grammar_point"
)

// Tag says which skills one study item exercises, primary first.
//
// Items are named by their natural keys rather than database ids, because the
// graph is resolved from files before anything is loaded; the store maps keys
// to ids.
type Tag struct {
	Book     string
	Lesson   int
	ItemType string
	// Korean keys a vocab item; Kind and Prompt key an exercise; Passage and
	// Index key a passage question; Point keys a grammar point.
	Korean  string
	Kind    string
	Prompt  string
	Passage string
	Index   int
	Point   string
	Skills  []string
}

// Graph is the resolved, validated skill map for one curriculum.
type Graph struct {
	// Skills in teaching order: by the position of the lesson that introduces
	// them, lesson-less skills first, then by declaration order.
	Skills []Skill
	Tags   []Tag
	// Position of each skill's lesson, 0 for lesson-less skills.
	Position map[string]int
	// Empty marks skills with nothing to drill. A diagnosis or a plan is
	// something to go and practise, so it never names one of these: their
	// misses stay unexplained, and they are not offered as a check.
	Empty map[string]bool
	byID  map[string]int
}

// Get returns the skill with the given id.
func (g *Graph) Get(id string) (Skill, bool) {
	i, ok := g.byID[id]
	if !ok {
		return Skill{}, false
	}
	return g.Skills[i], true
}

// Resolve validates skills against the loaded lessons and computes every
// item's tags. Like the seed parser, it reports every problem at once.
//
// The rules, each of which would otherwise produce a diagnosis that is quietly
// wrong:
//   - ids are unique, kinds are known, titles are present;
//   - every requires target exists, and the graph has no cycles;
//   - a skill does not require a skill first taught in a later lesson, since
//     "you are weak at X because of Y" cannot point at something not yet taught;
//   - a skill's lesson exists, and a vocab skill's words are that lesson's vocab;
//   - every tag on an item names a skill, and none is taught after the item.
func Resolve(lessons []seed.Lesson, list []Skill) (*Graph, error) {
	var errs []error
	bad := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	type lessonKey struct {
		book string
		no   int
	}
	byLesson := make(map[lessonKey]seed.Lesson, len(lessons))
	for _, l := range lessons {
		byLesson[lessonKey{l.Book, l.LessonNo}] = l
	}

	g := &Graph{Position: make(map[string]int, len(list)), byID: make(map[string]int, len(list))}
	for i, s := range list {
		switch {
		case strings.TrimSpace(s.ID) == "":
			bad("skill[%d]: id is empty", i)
			continue
		case g.Position[s.ID] != 0 || slices.ContainsFunc(list[:i], func(o Skill) bool { return o.ID == s.ID }):
			bad("skill %q: duplicate id", s.ID)
			continue
		}
		if !slices.Contains(kinds, s.Kind) {
			bad("skill %q: unknown kind %q (want one of %s)", s.ID, s.Kind, strings.Join(kinds, ", "))
		}
		if strings.TrimSpace(s.Title) == "" {
			bad("skill %q: title is empty", s.ID)
		}
		pos := 0
		if s.Lesson != 0 || s.Book != "" {
			l, ok := byLesson[lessonKey{s.Book, s.Lesson}]
			if !ok {
				bad("skill %q: lesson %d of %q is not loaded", s.ID, s.Lesson, s.Book)
			} else {
				pos = l.Position
				vocab := make(map[string]bool, len(l.Vocab))
				for _, v := range l.Vocab {
					vocab[v.Korean] = true
				}
				for _, w := range s.Words {
					if !vocab[w] {
						bad("skill %q: word %q is not vocabulary in %s lesson %d", s.ID, w, s.Book, s.Lesson)
					}
				}
			}
		}
		if len(s.Words) > 0 && s.Kind != KindVocab {
			bad("skill %q: only vocab skills list words", s.ID)
		}
		if s.Kind == KindVocab && len(s.Words) == 0 {
			bad("skill %q: a vocab skill needs words", s.ID)
		}
		g.Position[s.ID] = pos
		g.Skills = append(g.Skills, s)
	}
	// Position 0 is also "lesson-less", so membership is tracked separately.
	for i, s := range g.Skills {
		g.byID[s.ID] = i
	}

	for _, s := range g.Skills {
		for i, r := range s.Requires {
			req, ok := g.byID[r]
			switch {
			case slices.Contains(s.Requires[:i], r):
				bad("skill %q: requires %q twice", s.ID, r)
			case !ok:
				bad("skill %q: requires unknown skill %q", s.ID, r)
			case r == s.ID:
				bad("skill %q: requires itself", s.ID)
			case g.Position[s.ID] != 0 && g.Skills[req].Lesson != 0 && g.Position[r] > g.Position[s.ID]:
				bad("skill %q: requires %q, which is taught later", s.ID, r)
			}
		}
	}
	if cycle := findCycle(g); cycle != nil {
		bad("requires cycle: %s", strings.Join(cycle, " → "))
	}

	// Vocab skills tag their words; explicit tags and grammar points add more.
	wordSkills := map[lessonKey]map[string][]string{}
	for _, s := range g.Skills {
		if s.Kind != KindVocab {
			continue
		}
		k := lessonKey{s.Book, s.Lesson}
		if wordSkills[k] == nil {
			wordSkills[k] = map[string][]string{}
		}
		for _, w := range s.Words {
			wordSkills[k][w] = append(wordSkills[k][w], s.ID)
		}
	}

	check := func(l seed.Lesson, where string, ids []string) {
		for _, id := range ids {
			if _, ok := g.byID[id]; !ok {
				bad("%s lesson %d %s: unknown skill %q", l.Book, l.LessonNo, where, id)
				continue
			}
			if g.Position[id] > l.Position {
				bad("%s lesson %d %s: skill %q is taught in a later lesson", l.Book, l.LessonNo, where, id)
			}
		}
	}

	for _, l := range lessons {
		k := lessonKey{l.Book, l.LessonNo}
		for _, v := range l.Vocab {
			check(l, fmt.Sprintf("vocab %q", v.Korean), v.Skills)
			ids := merge(v.Skills, wordSkills[k][v.Korean])
			if len(ids) > 0 {
				g.Tags = append(g.Tags, Tag{Book: l.Book, Lesson: l.LessonNo, ItemType: ItemVocab, Korean: v.Korean, Skills: ids})
			}
		}
		// A point is an item too: its example is said out loud.
		for _, p := range l.GrammarPoints {
			if _, ok := g.byID[p.ID]; ok {
				g.Tags = append(g.Tags, Tag{Book: l.Book, Lesson: l.LessonNo, ItemType: ItemGrammarPoint, Point: p.ID, Skills: []string{p.ID}})
			}
		}
		for _, e := range l.Exercises {
			check(l, fmt.Sprintf("exercise %q", e.Prompt), e.Skills)
			var implicit []string
			if _, ok := g.byID[e.GrammarPoint]; ok && e.GrammarPoint != "" {
				implicit = []string{e.GrammarPoint}
			}
			// The grammar point leads when there are no explicit tags; an
			// explicit list leads otherwise, since its author chose the order.
			ids := merge(e.Skills, implicit)
			if len(e.Skills) == 0 {
				ids = merge(implicit, nil)
			}
			if len(ids) > 0 {
				g.Tags = append(g.Tags, Tag{Book: l.Book, Lesson: l.LessonNo, ItemType: ItemExercise, Kind: e.Kind, Prompt: e.Prompt, Skills: ids})
			}
		}
		for _, p := range l.Passages {
			for i, q := range p.Questions {
				check(l, fmt.Sprintf("passage question %q", q.Q), q.Skills)
				var implicit []string
				for _, gp := range q.GrammarPoints {
					if _, ok := g.byID[gp]; ok {
						implicit = append(implicit, gp)
					}
				}
				ids := merge(q.Skills, implicit)
				if len(ids) > 0 {
					g.Tags = append(g.Tags, Tag{Book: l.Book, Lesson: l.LessonNo, ItemType: ItemPassageQuestion, Passage: p.Korean, Index: i, Skills: ids})
				}
			}
		}
	}

	if err := errors.Join(errs...); err != nil {
		return nil, err
	}

	// Teaching order, stable within a lesson so the file's order is kept.
	slices.SortStableFunc(g.Skills, func(a, b Skill) int { return g.Position[a.ID] - g.Position[b.ID] })
	for i, s := range g.Skills {
		g.byID[s.ID] = i
	}
	return g, nil
}

// merge concatenates without duplicates, keeping first-seen order.
func merge(a, b []string) []string {
	out := make([]string, 0, len(a)+len(b))
	for _, s := range slices.Concat(a, b) {
		if !slices.Contains(out, s) {
			out = append(out, s)
		}
	}
	return out
}

// findCycle returns one requires cycle as a path that starts and ends on the
// same id, or nil.
func findCycle(g *Graph) []string {
	const (
		unvisited = iota
		active
		done
	)
	state := make(map[string]int, len(g.Skills))
	var stack []string
	var walk func(id string) []string
	walk = func(id string) []string {
		state[id] = active
		stack = append(stack, id)
		i, ok := g.byID[id]
		if ok {
			for _, r := range g.Skills[i].Requires {
				if _, known := g.byID[r]; !known || r == id {
					continue // reported elsewhere
				}
				switch state[r] {
				case active:
					start := slices.Index(stack, r)
					return append(slices.Clone(stack[start:]), r)
				case unvisited:
					if c := walk(r); c != nil {
						return c
					}
				}
			}
		}
		stack = stack[:len(stack)-1]
		state[id] = done
		return nil
	}
	for _, s := range g.Skills {
		if state[s.ID] == unvisited {
			if c := walk(s.ID); c != nil {
				return c
			}
		}
	}
	return nil
}

// Ancestors returns every skill id reachable through requires from id, nearest
// first (breadth-first), not including id itself.
func (g *Graph) Ancestors(id string) []string {
	return g.upstream(id, func(string) bool { return false })
}

// upstream is Ancestors, going no further past the skills stop names, which are
// left out themselves.
func (g *Graph) upstream(id string, stop func(string) bool) []string {
	var out []string
	seen := map[string]bool{id: true}
	queue := []string{id}
	for len(queue) > 0 {
		cur := queue[0]
		queue = queue[1:]
		s, ok := g.Get(cur)
		if !ok {
			continue
		}
		for _, r := range s.Requires {
			if !seen[r] && !stop(r) {
				seen[r] = true
				out = append(out, r)
				queue = append(queue, r)
			}
		}
	}
	return out
}

// FromStored rebuilds a graph from skills already validated and stored, in
// the order given. It does not validate: Resolve did that before they were
// stored.
func FromStored(list []Skill, position map[string]int) *Graph {
	g := &Graph{Skills: list, Position: position, byID: make(map[string]int, len(list))}
	for i, s := range list {
		g.byID[s.ID] = i
	}
	return g
}
