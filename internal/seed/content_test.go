package seed

import (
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
