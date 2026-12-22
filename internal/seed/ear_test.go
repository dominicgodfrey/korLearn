package seed

import (
	"encoding/json"
	"os"
	"slices"
	"strings"
	"testing"
)

// What each choice sounds like, for telling whether a pair can be told apart by
// ear. A syllable taken apart: first letter, vowel, and the final consonant
// folded into the seven sounds a final can have.
func sound(t *testing.T, s string) string {
	t.Helper()
	// In Unicode order. Two vowels that Seoul speech no longer keeps apart share
	// an entry: ㅐ/ㅔ, ㅒ/ㅖ and ㅙ/ㅚ/ㅞ.
	vowels := strings.Fields("a e ya ye eo e yeo ye o wa we we yo u wo we wi yu eu ui i")
	finals := strings.Fields("- k k k n n n t l k m l l l p l m p p t t ng t t k t p t")
	var out []string
	for _, r := range s {
		if r < '가' || r > '힣' {
			t.Fatalf("%q is not all Hangul syllables", s)
		}
		n := int(r - '가')
		out = append(out, string(rune('A'+n/588)), vowels[n%588/28], finals[n%28])
	}
	// A final before a silent ㅇ is said as itself, so it is not folded there.
	runes := []rune(s)
	for i := 0; i+1 < len(runes); i++ {
		if int(runes[i+1]-'가')/588 == 11 {
			out[i*3+2] = string(rune('0' + int(runes[i]-'가')%28))
		}
	}
	return strings.Join(out, " ")
}

// Nobody may be asked to hear a difference that is not there: 낫, 낮 and 낱 are
// one sound, and so are 개 and 게.
func TestEveryPairToTellApartByEarSoundsDifferent(t *testing.T) {
	if sound(t, "낫") != sound(t, "낮") || sound(t, "개") != sound(t, "게") || sound(t, "밤") == sound(t, "밥") {
		t.Fatal("the test's own idea of what sounds alike is off")
	}
	lessons, err := LoadDirs(os.DirFS("../../content"))
	if err != nil {
		t.Fatal(err)
	}
	for _, l := range lessons {
		var picks, first int
		for _, e := range l.Exercises {
			if !e.ByEar() {
				continue
			}
			var p struct {
				Speak   string
				Choices []string
			}
			if err := json.Unmarshal(e.Payload, &p); err != nil {
				t.Fatal(err)
			}
			picks++
			if p.Choices[0] == p.Speak {
				first++
			}
			if p.Speak != e.Answer[0] {
				t.Errorf("%s: plays %q but the answer is %q", e.Prompt, p.Speak, e.Answer[0])
			}
			var heard []string
			for _, c := range p.Choices {
				s := sound(t, c)
				if slices.Contains(heard, s) {
					t.Errorf("%s: %q sounds the same as another choice", e.Prompt, c)
				}
				heard = append(heard, s)
			}
		}
		if l.Book == "Hangul" && (picks < 10 || picks > 16) {
			t.Errorf("%s has %d sounds to pick out, want 10 to 16", l.Title, picks)
		}
		if picks > 0 && (first*4 < picks || first*4 > picks*3) {
			t.Errorf("%s: the first choice is right %d times in %d; it gives itself away", l.Title, first, picks)
		}
	}
}
