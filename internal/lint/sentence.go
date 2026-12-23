package lint

import (
	"fmt"
	"slices"
	"strings"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

// Unlisted is a sentence that is right, or may well be, and is missing from the
// accepted answers of the exercise that would then call it wrong.
type Unlisted struct {
	Book     string
	LessonNo int
	Position int
	Where    string
	Text     string
	// Built is whether it is the decoys that make it.
	Built bool
}

func (u Unlisted) String() string {
	why := "is as right as one that is listed, and is not listed itself"
	if u.Built {
		why = "can be built from the decoys, and may be right"
	}
	return fmt.Sprintf("%s lesson %d (position %d): %s: %q %s", u.Book, u.LessonNo, u.Position, u.Where, u.Text, why)
}

// alternatives are words that can always stand in for one another.
var alternatives = [][]string{
	{"네", "예"},
	{"아니요", "아뇨"},
	{"아니에요", "아녜요"},
	{"저는", "전"},
}

// Sentences reports the right answers missing from the sentences to be put into
// Korean. Whether a list is complete is for a person to say, but some of what
// belongs in it follows from what is there: 아뇨 wherever there is 아니요, a name
// without 씨 wherever it is there with it. So does which decoy is a trap for the
// author: 학생이 beside 학생은 makes a sentence that is good Korean.
func Sentences(lessons []seed.Lesson) []Unlisted {
	var out []Unlisted
	for _, l := range lessons {
		for i, e := range l.Exercises {
			if e.Kind != seed.KindSentence {
				continue
			}
			listed := map[string]bool{}
			for _, a := range e.Answer {
				listed[strings.Join(seed.SentenceWords(a), "")] = true
			}
			report := func(words []string, built bool) {
				key := strings.Join(words, "")
				if listed[key] {
					return
				}
				listed[key] = true
				out = append(out, Unlisted{
					Book: l.Book, LessonNo: l.LessonNo, Position: l.Position,
					Where: fmt.Sprintf("exercises[%d].answer", i), Text: strings.Join(words, " "), Built: built,
				})
			}
			for _, a := range e.Answer {
				words := seed.SentenceWords(a)
				for at := range words {
					for _, other := range standIns(words, at) {
						report(other, false)
					}
				}
			}
			words := seed.SentenceWords(e.Answer[0])
			for at, w := range words {
				for _, d := range e.Decoys() {
					if marksSameNoun(w, d) {
						report(replace(words, at, 1, d), true)
					}
				}
			}
		}
	}
	return out
}

// standIns is a sentence with the word at `at` said another way.
func standIns(words []string, at int) [][]string {
	var out [][]string
	for _, set := range alternatives {
		if slices.Contains(set, words[at]) {
			for _, w := range set {
				out = append(out, replace(words, at, 1, w))
			}
		}
	}
	if at+1 < len(words) {
		if particle, ok := strings.CutPrefix(words[at+1], "씨"); ok {
			if pair, ok := pairOf(particle); ok {
				particle = pair[0]
				if !endsInConsonant(words[at]) {
					particle = pair[1]
				}
			}
			out = append(out, replace(words, at, 2, words[at]+particle))
		}
	}
	return out
}

func replace(words []string, at, n int, with string) []string {
	return slices.Concat(words[:at], []string{with}, words[at+n:])
}

// pairs are the particles that say what a noun does, after a consonant and after
// a vowel. Which of the two pairs is meant is often a matter of emphasis.
var pairs = [][2]string{{"은", "는"}, {"이", "가"}}

func pairOf(particle string) ([2]string, bool) {
	for _, p := range pairs {
		if particle == p[0] || particle == p[1] {
			return p, true
		}
	}
	return [2]string{}, false
}

// changesBeforeGa are the nouns that take another shape before 가 (제가), so that 저가 is no word.
var changesBeforeGa = []string{"저", "나", "너", "누구"}

// marksSameNoun reports whether decoy is the noun of word under the other
// particle, and spelled right.
func marksSameNoun(word, decoy string) bool {
	split := func(w string) (string, string) {
		r := []rune(w)
		return string(r[:len(r)-1]), string(r[len(r)-1:])
	}
	noun, one := split(word)
	other, two := split(decoy)
	pair, ok := pairOf(two)
	if _, marked := pairOf(one); !ok || !marked || noun != other || noun == "" {
		return false
	}
	if two == "가" && slices.Contains(changesBeforeGa, noun) {
		return false
	}
	return (two == pair[0]) == endsInConsonant(noun)
}

func endsInConsonant(word string) bool {
	r := []rune(word)
	last := r[len(r)-1]
	return last >= '가' && last <= '힣' && (last-'가')%28 != 0
}
