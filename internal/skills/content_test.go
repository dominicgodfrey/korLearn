package skills

import (
	"os"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

// Solid needs typed answers, so a skill with nothing to type could never get
// there. Every skill in the public content that has anything to study, the
// script ones included, must reach it on one perfect run through the lessons.
func TestEverySkillInTheContentCanBecomeSolid(t *testing.T) {
	content := os.DirFS("../../content")
	lessons, err := seed.LoadDirs(content)
	if err != nil {
		t.Fatal(err)
	}
	list, err := LoadDirs(content)
	if err != nil {
		t.Fatal(err)
	}
	g, err := Resolve(lessons, list)
	if err != nil {
		t.Fatal(err)
	}

	// One perfect run through every module, with the stages each one records.
	tags := map[ItemRef][]string{}
	var run []Attempt
	for i, tag := range g.Tags {
		ref := ItemRef{tag.ItemType, int64(i)}
		tags[ref] = tag.Skills
		stages := []string{"typed"}
		switch {
		case tag.ItemType == ItemVocab:
			stages = []string{"flip", "mc", "tiles", "typed", "spoken"}
		case tag.Kind == seed.KindMatching, tag.Kind == seed.KindPick:
			stages = []string{"mc"}
		case tag.ItemType == ItemGrammarPoint:
			stages = []string{"spoken"}
		}
		for _, stage := range stages {
			run = append(run, Attempt{ItemType: ref.Type, ItemID: ref.ID, Stage: stage, Correct: true, At: now})
		}
	}

	est := Mastery(run, tags, now)
	for _, s := range g.Skills {
		if e, ok := est[s.ID]; ok && e.Status != StatusSolid {
			t.Errorf("%s: %s at %.2f after a perfect run of its lessons, want solid", s.ID, e.Status, e.Mastery)
		}
	}
}
