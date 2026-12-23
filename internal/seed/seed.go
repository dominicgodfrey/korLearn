// Package seed parses the hand-authored lesson files under content/.
//
// Seed files are the only source of curriculum content: the SQLite database is
// derived from them on every startup and can be deleted at any time without
// losing anything but attempt history. Because the files are hand-authored,
// parsing is deliberately strict — an unknown field is far more likely to be a
// typo that would silently drop content than a deliberate extension.
package seed

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"slices"
	"strings"

	"golang.org/x/text/unicode/norm"
)

// SchemaVersion is the newest seed schema this binary understands. Bump it in
// lockstep with a migration when the shape changes.
//
// Version 3 added the optional skills tags. Everything it added is optional,
// so version 2 files are still accepted unchanged: a content pack written
// before the skill map existed keeps loading, it just contributes no tags.
const SchemaVersion = 3

// MinSchemaVersion is the oldest seed schema still accepted.
const MinSchemaVersion = 2

// Lesson is one seed file: a single lesson of a single textbook.
type Lesson struct {
	SchemaVersion int    `json:"schemaVersion"`
	Book          string `json:"book"`
	LessonNo      int    `json:"lesson"`
	// Position orders every lesson across every book in one global sequence.
	// Content is "unlocked" when its position is at or below the current one.
	Position int    `json:"position"`
	Title    string `json:"title"`
	// Intro is the English overview shown before anything is studied: what this
	// chapter is for and what you should be able to do afterwards. English on
	// purpose — it is the one place the goal matters more than the immersion.
	Intro string `json:"intro"`
	// AllowExtra lists tokens the lexicon lint should not flag for this lesson —
	// particles and inflections that will never match an earlier dictionary form.
	AllowExtra []string `json:"allowExtra,omitempty"`
	// CoverageExempt names vocabulary deliberately left out of the comprehension
	// coverage requirement. Every entry must be a Korean word this lesson
	// teaches, so an exemption cannot outlive the word it was written for.
	CoverageExempt []string       `json:"coverageExempt,omitempty"`
	Vocab          []Vocab        `json:"vocab"`
	GrammarPoints  []GrammarPoint `json:"grammarPoints,omitempty"`
	Exercises      []Exercise     `json:"exercises,omitempty"`
	Passages       []Passage      `json:"passages,omitempty"`
	// Figures are visual references for the lesson: a letter chart, a map to
	// answer location questions from, a family tree, a table of numbers. An
	// exercise points at one with payload.figure to be answered from it.
	Figures []Figure `json:"figures,omitempty"`
}

// Figure kinds the frontend knows how to draw. Data is kind-specific and
// stored opaquely, like an exercise payload.
var FigureKinds = map[string]bool{
	"letters":  true, // a grid of letters or syllables, each with its sound
	"table":    true, // rows and columns of text
	"scene":    true, // labelled places on a plan, for location words
	"tree":     true, // people in generations, for kinship terms
	"timeline": true, // events through a day or week
}

type Figure struct {
	ID      string          `json:"id"`
	Kind    string          `json:"kind"`
	Title   string          `json:"title"`
	Caption string          `json:"caption,omitempty"`
	Data    json.RawMessage `json:"data"`
}

// Vocab is one dictionary entry. The grammatical metadata is carried from the
// first lesson onward so that Intermediate 1 does not force a schema migration.
type Vocab struct {
	Korean  string   `json:"korean"`
	English []string `json:"english"`
	// Accept lists other typed answers that are just as right as Korean, where
	// the headword's own notation cannot say so: 예 for 네, 일학년 for 1학년.
	Accept []string `json:"accept,omitempty"`
	// Say is the entry as people say it, where the dictionary form is something
	// nobody says: 안녕하세요. for 안녕하다. Optional, and no part of what the entry
	// is found by.
	Say *Say `json:"say,omitempty"`
	// NotAlone marks a word that is never said by itself, like 씨, which follows
	// a name. Listen and repeat does not ask for it.
	NotAlone bool `json:"notAlone,omitempty"`
	// POS is a part of speech: noun, verb, adjective, adverb, particle, expression.
	POS string `json:"pos"`
	// SpeechLevel is deferential, polite, intimate, plain, or empty where the
	// distinction does not apply.
	SpeechLevel string `json:"speechLevel,omitempty"`
	// Irregular names the irregular conjugation class (ㅂ, ㄷ, ㅅ, 르, 으, ㄹ),
	// nil for regular entries.
	Irregular *string `json:"irregular"`
	Notes     string  `json:"notes,omitempty"`
	// Skills tags the entry with skill-map ids beyond the vocab skills that
	// already list it by word. Resolved against the skill map at load time.
	Skills []string `json:"skills,omitempty"`
}

// Say is something to say, and what it means said that way.
type Say struct {
	Korean  string `json:"korean"`
	English string `json:"english"`
}

// GrammarPoint is a named pattern that exercises can be attributed to, so the
// dashboard can aggregate weakness by grammar point rather than by item.
type GrammarPoint struct {
	// ID is referenced by Exercise.GrammarPoint and is unique within a lesson.
	ID          string `json:"id"`
	Title       string `json:"title"`
	Explanation string `json:"explanation"`
	// Example is the one worked example shown before the point is drilled.
	// Singular by design: the grammar module shows an example and then moves to
	// practice, and a list here is how a chapter turns into a textbook.
	Example Example `json:"example"`
}

// Example is a sentence and its translation.
type Example struct {
	Korean  string `json:"korean"`
	English string `json:"english"`
}

// Exercise kinds. An unknown kind is rejected at parse time rather than stored,
// because a kind the frontend cannot render would otherwise fail silently.
const (
	KindFillBlank = "fill_blank"
	KindMatching  = "matching"
	KindPick      = "pick"
	// KindSentence is a whole sentence to put into Korean: the prompt is its
	// English, and the answer every sentence that is right.
	KindSentence = "sentence"
)

// Exercise is one authored drill. Payload carries kind-specific extras (the
// pairs of a matching exercise, for instance) and is stored opaquely.
type Exercise struct {
	Kind string `json:"kind"`
	// GrammarPoint optionally references a GrammarPoint.ID in the same lesson.
	GrammarPoint string `json:"grammarPoint,omitempty"`
	// Skills names every skill a correct answer demonstrates, most specific
	// first. The first one is the exercise's primary skill; the rest are the
	// prerequisites it leans on, which is what lets a miss here be traced
	// upstream. A grammarPoint whose id is also a skill id is added
	// implicitly and does not need repeating.
	Skills  []string        `json:"skills,omitempty"`
	Prompt  string          `json:"prompt"`
	Answer  []string        `json:"answer"`
	Payload json.RawMessage `json:"payload,omitempty"`
	// English is what a fill-in-the-blank sentence means with its answer in
	// place. It is shown once the question has been answered, never before.
	English string `json:"english,omitempty"`
}

// ByEar reports whether the exercise plays a sound and asks which one it was.
// Those belong to the listen step and no other; the grammar step asks the rest.
// The store's count of them has to draw the same line.
func (e Exercise) ByEar() bool {
	var p struct {
		Speak string `json:"speak"`
	}
	return e.Kind == KindPick && len(e.Payload) > 0 && json.Unmarshal(e.Payload, &p) == nil && p.Speak != ""
}

// Passage is a reading comprehension text with free-response questions. Answers
// are graded by the LLM against Reference rather than matched exactly.
type Passage struct {
	Korean    string            `json:"korean"`
	Questions []PassageQuestion `json:"questions"`
}

type PassageQuestion struct {
	Q string `json:"q"`
	// Reference is a model answer given to the grader as context, never shown
	// to the user before they answer.
	Reference string `json:"reference"`
	// GrammarPoints names the patterns this question is written to elicit,
	// referencing GrammarPoint.ID in the same lesson. This is authoring intent,
	// not a guarantee — nothing can force an answer to use a pattern — but it
	// is what the coverage check reads, and the grader's rubric is what
	// notices when an answer dodges it.
	GrammarPoints []string `json:"grammarPoints,omitempty"`
	// Skills adds skill-map tags beyond the grammar points, as on Exercise.
	Skills []string `json:"skills,omitempty"`
}

// BookTitle corrects a title early content files used: the books are called
// Beginning 1 and 2, not Beginner. The title is part of what a lesson is found
// by, so a private pack still using the old one has to land on the same books.
func BookTitle(book string) string {
	if n, ok := strings.CutPrefix(book, "Integrated Korean Beginner "); ok {
		return "Integrated Korean Beginning " + n
	}
	return book
}

// Parse reads one seed file. name is used only in error messages.
//
// The input is normalized to Unicode NFC before decoding. Hangul has both
// composed and decomposed representations that look identical but compare
// unequal, and vocab is keyed on its Korean text — a decomposed file would
// insert duplicate rows that never match a user's typed answer.
func Parse(name string, data []byte) (Lesson, error) {
	var l Lesson
	if err := DecodeStrict(data, &l); err != nil {
		return Lesson{}, fmt.Errorf("%s: %w", name, err)
	}
	l.Book = BookTitle(l.Book)
	if err := l.validate(); err != nil {
		return Lesson{}, fmt.Errorf("%s: %w", name, err)
	}
	return l, nil
}

// DecodeStrict reads the one JSON object in a content file. A misspelled field
// is an error, and so is anything after the object: a second lesson pasted below
// the first would otherwise be ignored without a word.
func DecodeStrict(data []byte, v any) error {
	dec := json.NewDecoder(strings.NewReader(string(norm.NFC.Bytes(TrimBOM(data)))))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return err
	}
	if _, err := dec.Token(); err != io.EOF {
		return errors.New("there is something after the closing brace; a file holds one JSON object")
	}
	return nil
}

// validate reports every problem in a lesson at once. Hand-authoring is a
// write-check-fix loop, and surfacing one error per run makes it a slow one.
func (l Lesson) validate() error {
	var errs []error
	bad := func(format string, a ...any) {
		errs = append(errs, fmt.Errorf(format, a...))
	}

	if l.SchemaVersion < MinSchemaVersion || l.SchemaVersion > SchemaVersion {
		// Nothing below can be trusted if the shape is from another version.
		return fmt.Errorf("schemaVersion %d, want %d to %d", l.SchemaVersion, MinSchemaVersion, SchemaVersion)
	}
	if strings.TrimSpace(l.Book) == "" {
		bad("book is empty")
	}
	if strings.TrimSpace(l.Title) == "" {
		bad("title is empty")
	}
	if strings.TrimSpace(l.Intro) == "" {
		// The chapter page leads with this. A blank one is a chapter that opens
		// on nothing and never says what it is for.
		bad("intro is empty")
	}
	if l.LessonNo < 1 {
		bad("lesson must be >= 1, got %d", l.LessonNo)
	}
	if l.Position < 1 {
		bad("position must be >= 1, got %d", l.Position)
	}

	seenFigure := make(map[string]bool, len(l.Figures))
	for i, f := range l.Figures {
		switch {
		case strings.TrimSpace(f.ID) == "":
			bad("figures[%d]: id is empty", i)
		case seenFigure[f.ID]:
			bad("figures[%d]: duplicate id %q", i, f.ID)
		case !FigureKinds[f.Kind]:
			bad("figures[%d]: unknown kind %q", i, f.Kind)
		case len(f.Data) == 0 || !json.Valid(f.Data):
			bad("figures[%d]: data must be JSON", i)
		}
		seenFigure[f.ID] = true
	}

	seenKorean := make(map[string]int, len(l.Vocab))
	for i, v := range l.Vocab {
		switch {
		case strings.TrimSpace(v.Korean) == "":
			bad("vocab[%d]: korean is empty", i)
		case seenKorean[v.Korean] > 0:
			// Vocab is upserted on (chapter, korean); duplicates would collapse
			// into one row and quietly lose whichever definition loaded second.
			bad("vocab[%d]: %q duplicates vocab[%d]", i, v.Korean, seenKorean[v.Korean]-1)
		default:
			seenKorean[v.Korean] = i + 1
		}
		if len(v.English) == 0 {
			bad("vocab[%d] (%s): needs at least one english gloss", i, v.Korean)
		}
		if strings.TrimSpace(v.POS) == "" {
			bad("vocab[%d] (%s): pos is empty", i, v.Korean)
		}
		if v.Say != nil {
			if strings.TrimSpace(v.Say.Korean) == "" || strings.TrimSpace(v.Say.English) == "" {
				bad("vocab[%d] (%s): say needs both korean and english", i, v.Korean)
			}
			if v.NotAlone {
				bad("vocab[%d] (%s): has a say, so it cannot be notAlone", i, v.Korean)
			}
		}
	}

	points := make(map[string]bool, len(l.GrammarPoints))
	for i, g := range l.GrammarPoints {
		switch {
		case strings.TrimSpace(g.ID) == "":
			bad("grammarPoints[%d]: id is empty", i)
		case points[g.ID]:
			bad("grammarPoints[%d]: duplicate id %q", i, g.ID)
		default:
			points[g.ID] = true
		}
		if strings.TrimSpace(g.Title) == "" {
			bad("grammarPoints[%d] (%s): title is empty", i, g.ID)
		}
		if strings.TrimSpace(g.Example.Korean) == "" {
			bad("grammarPoints[%d] (%s): example.korean is empty", i, g.ID)
		}
		if strings.TrimSpace(g.Example.English) == "" {
			// Without a translation the example teaches nothing on its own, and
			// the grammar module shows it before any practice.
			bad("grammarPoints[%d] (%s): example.english is empty", i, g.ID)
		}
	}

	// An exemption for a word the lesson does not teach is dead config that will
	// silently stop exempting anything the moment the word is renamed.
	for i, word := range l.CoverageExempt {
		if seenKorean[word] == 0 {
			bad("coverageExempt[%d]: %q is not vocabulary in this lesson", i, word)
		}
	}

	// Exercises are stored keyed on (chapter, kind, prompt) and passages on
	// (chapter, korean); a duplicate would overwrite its twin on load rather
	// than appear twice, so it is rejected here where the file is visible.
	seenExercise := make(map[string]int, len(l.Exercises))
	for i, e := range l.Exercises {
		if !slices.Contains([]string{KindFillBlank, KindMatching, KindPick, KindSentence}, e.Kind) {
			bad("exercises[%d]: unknown kind %q", i, e.Kind)
		}
		key := e.Kind + "\x00" + e.Prompt
		if prev, dup := seenExercise[key]; dup {
			bad("exercises[%d]: same kind and prompt as exercises[%d]", i, prev)
		} else {
			seenExercise[key] = i
		}
		if strings.TrimSpace(e.Prompt) == "" {
			bad("exercises[%d]: prompt is empty", i)
		}
		if len(e.Answer) == 0 {
			bad("exercises[%d]: needs at least one accepted answer", i)
		}
		if e.English != "" && e.Kind != KindFillBlank {
			// Nothing would ever show it.
			bad("exercises[%d]: english is for %s only", i, KindFillBlank)
		}
		if e.Kind == KindMatching {
			if err := checkPairs(e.Payload); err != nil {
				bad("exercises[%d]: %w", i, err)
			}
		}
		if e.Kind == KindPick && len(e.Answer) > 0 {
			if err := checkChoices(e.Answer, e.Payload); err != nil {
				bad("exercises[%d]: %w", i, err)
			}
		}
		if e.Kind == KindSentence && len(e.Answer) > 0 {
			if err := checkSentence(e.Answer, e.Payload); err != nil {
				bad("exercises[%d]: %w", i, err)
			}
		}
		if e.GrammarPoint != "" && !points[e.GrammarPoint] {
			bad("exercises[%d]: grammarPoint %q is not declared in this lesson", i, e.GrammarPoint)
		}
	}

	seenPassage := make(map[string]int, len(l.Passages))
	for i, p := range l.Passages {
		if strings.TrimSpace(p.Korean) == "" {
			bad("passages[%d]: korean is empty", i)
		} else if prev, dup := seenPassage[p.Korean]; dup {
			bad("passages[%d]: same korean text as passages[%d]", i, prev)
		} else {
			seenPassage[p.Korean] = i
		}
		if len(p.Questions) == 0 {
			bad("passages[%d]: needs at least one question", i)
		}
		for j, q := range p.Questions {
			if strings.TrimSpace(q.Q) == "" {
				bad("passages[%d].questions[%d]: q is empty", i, j)
			}
			if strings.TrimSpace(q.Reference) == "" {
				// The grader has nothing to compare against without one.
				bad("passages[%d].questions[%d]: reference is empty", i, j)
			}
			for k, id := range q.GrammarPoints {
				if !points[id] {
					bad("passages[%d].questions[%d].grammarPoints[%d]: %q is not declared in this lesson", i, j, k, id)
				}
			}
		}
	}

	return errors.Join(errs...)
}

// checkPairs rejects a matching exercise that cannot be finished. The grammar
// module moves on once every left item is matched to its right one, so with no
// pairs, or with the same text twice on one side, "Continue" never appears.
func checkPairs(payload json.RawMessage) error {
	var p struct {
		Pairs [][]string `json:"pairs"`
	}
	if len(payload) > 0 {
		if err := json.Unmarshal(payload, &p); err != nil {
			return fmt.Errorf("matching payload: %w", err)
		}
	}
	if len(p.Pairs) == 0 {
		return errors.New("matching needs payload.pairs")
	}
	var seen [2]map[string]bool
	seen[0], seen[1] = map[string]bool{}, map[string]bool{}
	for i, pair := range p.Pairs {
		if len(pair) != 2 || strings.TrimSpace(pair[0]) == "" || strings.TrimSpace(pair[1]) == "" {
			return fmt.Errorf("pairs[%d] needs a left and a right text", i)
		}
		for side, text := range pair {
			if seen[side][text] {
				return fmt.Errorf("pairs[%d]: %q appears twice on one side", i, text)
			}
			seen[side][text] = true
		}
	}
	return nil
}

// Bounds on what a pick offers. More than four is a list to search, and on a
// phone it no longer fits above the thumb.
const (
	minChoices = 2
	maxChoices = 4
)

// checkChoices rejects a pick that marks a right answer wrong: the first
// accepted answer has to be on offer, and nothing else on offer may be right.
func checkChoices(answer []string, payload json.RawMessage) error {
	var p struct {
		Choices []string `json:"choices"`
		Speak   *string  `json:"speak"`
	}
	if len(payload) > 0 {
		if err := json.Unmarshal(payload, &p); err != nil {
			return fmt.Errorf("pick payload: %w", err)
		}
	}
	if n := len(p.Choices); n < minChoices || n > maxChoices {
		return fmt.Errorf("pick needs %d to %d payload.choices, got %d", minChoices, maxChoices, n)
	}
	if p.Speak != nil && strings.TrimSpace(*p.Speak) == "" {
		// It would be asked as if there were a sound, or not at all.
		return errors.New("pick has an empty payload.speak")
	}
	seen := map[string]bool{}
	for i, c := range p.Choices {
		if strings.TrimSpace(c) == "" {
			return fmt.Errorf("choices[%d] is empty", i)
		}
		if seen[strings.TrimSpace(c)] {
			return fmt.Errorf("choices[%d]: %q is offered twice", i, c)
		}
		seen[strings.TrimSpace(c)] = true
		if c != answer[0] && slices.Contains(answer, c) {
			return fmt.Errorf("choices[%d]: %q is also accepted, so two choices are right", i, c)
		}
	}
	if !slices.Contains(p.Choices, answer[0]) {
		return fmt.Errorf("the answer %q is not one of the choices", answer[0])
	}
	return nil
}

// TrimBOM drops a leading UTF-8 byte order mark, which Windows editors and
// PowerShell add and encoding/json refuses.
func TrimBOM(data []byte) []byte {
	return bytes.TrimPrefix(data, []byte("\xef\xbb\xbf"))
}
