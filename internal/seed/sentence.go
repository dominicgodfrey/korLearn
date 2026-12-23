package seed

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"unicode"
)

// maxTiles is the most word tiles a sentence is built from, decoys included.
// More no longer fit above the thumbs on a phone.
const maxTiles = 8

// SentenceWords is a sentence as it is compared and built: its words, without the
// punctuation. wordsOf in web/src/sentence.ts cuts it the same way.
func SentenceWords(sentence string) []string {
	return strings.FieldsFunc(sentence, func(r rune) bool {
		return unicode.IsSpace(r) || strings.ContainsRune(".,!?", r)
	})
}

// Decoys is the word tiles of a sentence that do not belong in it.
func (e Exercise) Decoys() []string {
	var p struct {
		Decoys []string `json:"decoys"`
	}
	if len(e.Payload) == 0 || json.Unmarshal(e.Payload, &p) != nil {
		return nil
	}
	return p.Decoys
}

// checkSentence rejects a sentence that cannot be asked as written, or that would
// call a right answer wrong. It is built from the words of its first answer among
// the decoys, and compared by its words alone.
func checkSentence(answer []string, payload json.RawMessage) error {
	var errs []error
	bad := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	seen := map[string]int{}
	words := map[string]bool{}
	for i, a := range answer {
		own := SentenceWords(a)
		if len(own) == 0 || a != strings.Join(strings.Fields(a), " ") || !strings.ContainsAny(a[len(a)-1:], ".?!") {
			bad("answer[%d]: %q is not written as a sentence, with one space between words and a full stop or a question mark", i, a)
			continue
		}
		key := strings.Join(own, "")
		if first, dup := seen[key]; dup {
			bad("answer[%d]: %q is answer[%d] again, spacing and punctuation aside", i, a, first)
		} else {
			seen[key] = i
		}
		for _, w := range own {
			words[w] = true
		}
	}

	var p struct {
		Decoys []string `json:"decoys"`
	}
	if len(payload) > 0 {
		if err := DecodeStrict(payload, &p); err != nil {
			return fmt.Errorf("sentence payload: %w", err)
		}
	}
	for i, d := range p.Decoys {
		switch {
		case !slices.Equal(SentenceWords(d), []string{d}):
			bad("decoys[%d]: %q is not one word", i, d)
		case slices.Contains(p.Decoys[:i], d):
			bad("decoys[%d]: %q is there twice", i, d)
		case words[d]:
			bad("decoys[%d]: %q is a word of an accepted answer", i, d)
		}
	}
	n := len(SentenceWords(answer[0]))
	if n < 2 {
		bad("a sentence needs at least two words to put in order")
	}
	if n+len(p.Decoys) > maxTiles {
		bad("%d words and %d decoys are more than %d tiles", n, len(p.Decoys), maxTiles)
	}
	return errors.Join(errs...)
}
