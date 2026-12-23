package seed

import (
	"os"
	"slices"
	"strings"
	"testing"
)

func TestSentenceWords(t *testing.T) {
	got := SentenceWords("아니요, 저는 1학년이에요.")
	if !slices.Equal(got, []string{"아니요", "저는", "1학년이에요"}) {
		t.Errorf("words = %q", got)
	}
}

func TestCheckSentence(t *testing.T) {
	ok := []string{"저는 학생이에요.", "학생이에요."}
	for _, c := range []struct {
		name    string
		answer  []string
		payload string
		// want is part of the complaint, empty where there is none.
		want string
	}{
		{"as it should be", ok, `{"decoys":["학생예요"]}`, ""},
		{"no decoys", ok, "", ""},
		{"no full stop", []string{"저는 학생이에요"}, "", "not written as a sentence"},
		{"two spaces", []string{"저는  학생이에요."}, "", "not written as a sentence"},
		{"the same but for its spacing", []string{"저는 한국 사람이에요.", "저는 한국사람이에요."}, "", "answer[0] again"},
		{"one word", []string{"학생이에요."}, "", "at least two words"},
		{"a decoy that belongs", ok, `{"decoys":["저는"]}`, "a word of an accepted answer"},
		{"a decoy of two words", ok, `{"decoys":["저 는"]}`, "not one word"},
		{"a decoy with its full stop", ok, `{"decoys":["학생예요."]}`, "not one word"},
		{"a decoy twice", ok, `{"decoys":["학생예요","학생예요"]}`, "twice"},
		{"too many tiles", ok, `{"decoys":["가","나","다","라","마","바","사"]}`, "more than 8 tiles"},
		{"a misspelled field", ok, `{"decoy":["학생예요"]}`, "unknown field"},
	} {
		err := checkSentence(c.answer, []byte(c.payload))
		if c.want == "" && err != nil || c.want != "" && (err == nil || !strings.Contains(err.Error(), c.want)) {
			t.Errorf("%s: %v, want %q", c.name, err, c.want)
		}
	}
}

// Every pattern of a lesson past the alphabet ends in whole sentences, and enough
// of them that one is left to write after the tiles.
func TestLessonOnePatternsHaveSentences(t *testing.T) {
	lessons, err := LoadDirs(os.DirFS("../../content"))
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range lessons {
		if l.Position != 11 {
			continue
		}
		n := map[string]int{}
		for _, e := range l.Exercises {
			if e.Kind == KindSentence {
				n[e.GrammarPoint]++
			}
		}
		for _, g := range l.GrammarPoints {
			if n[g.ID] < 3 {
				t.Errorf("%s has %d sentences, want 3", g.ID, n[g.ID])
			}
		}
	}
}
