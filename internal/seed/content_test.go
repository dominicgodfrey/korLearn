package seed

import (
	"encoding/json"
	"os"
	"slices"
	"testing"
)

// The public content itself, for what a rewrite of a lesson can quietly drop.
func TestPublicContentKeepsAcceptedAnswersAndCharts(t *testing.T) {
	lessons, err := LoadDirs(os.DirFS("../../content"))
	if err != nil {
		t.Fatal(err)
	}
	either := [][2]string{{"네", "예"}, {"아니요", "아뇨"}}
	var lesson1 bool
	for _, l := range lessons {
		for _, e := range l.Exercises {
			// A listening drill (payload) wants the exact syllable, 예 included.
			if e.Kind != KindFillBlank || len(e.Payload) > 0 {
				continue
			}
			for _, pair := range either {
				if slices.Contains(e.Answer, pair[0]) != slices.Contains(e.Answer, pair[1]) {
					t.Errorf("%s lesson %d: %q takes %v, but %s and %s are both right", l.Book, l.LessonNo, e.Prompt, e.Answer, pair[0], pair[1])
				}
			}
		}
		if l.Position != 11 {
			continue
		}
		lesson1 = true
		if got := len(l.Figures); got != 3 {
			t.Errorf("%s has %d charts, want 3", l.Title, got)
		}
	}
	if !lesson1 {
		t.Error("no lesson at position 11")
	}
}

// Writing what you hear takes knowing how a block is put together. The points
// that explain it come before the first exercise that asks for it.
func TestBlocksAreExplainedBeforeTheyAreWrittenByEar(t *testing.T) {
	lessons, err := LoadDirs(os.DirFS("../../content"))
	if err != nil {
		t.Fatal(err)
	}
	explains := map[int]string{1: "hg-silent-ieung", 2: "hg-blocks"}
	for _, l := range lessons {
		point, ok := explains[l.Position]
		if !ok {
			continue
		}
		delete(explains, l.Position)
		at := func(id string) int {
			return slices.IndexFunc(l.GrammarPoints, func(g GrammarPoint) bool { return g.ID == id })
		}
		for _, e := range l.Exercises {
			var heard struct{ Speak string }
			if e.Kind != KindFillBlank || json.Unmarshal(e.Payload, &heard) != nil || heard.Speak == "" {
				continue
			}
			if at(e.GrammarPoint) < at(point) {
				t.Errorf("lesson %d: %q is asked under %s, before %s", l.LessonNo, e.Prompt, e.GrammarPoint, point)
			}
		}
	}
	if len(explains) > 0 {
		t.Errorf("no lesson to check for %v", explains)
	}
}
