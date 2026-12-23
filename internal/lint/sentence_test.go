package lint

import (
	"slices"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

func TestSentencesFindsWhatIsRightAndNotListed(t *testing.T) {
	for _, c := range []struct {
		name   string
		answer []string
		decoys string
		want   []string
	}{
		{"complete", []string{"네, 저는 학생이에요.", "예, 저는 학생이에요.", "네, 전 학생이에요.", "예, 전 학생이에요."}, `["저도","학생예요"]`, nil},
		{"the other word for yes", []string{"네, 학생이에요."}, `[]`, []string{"예 학생이에요"}},
		{"the other word for no, and the short form", []string{"아니요, 학생이 아니에요."}, `[]`, []string{"아뇨 학생이 아니에요", "아니요 학생이 아녜요"}},
		{"a name without 씨, after a consonant and a vowel", []string{"다니엘 씨는 유키 씨가 아니에요.", "다니엘 씨는 유키 씨가 아녜요."}, `[]`,
			[]string{"다니엘은 유키 씨가 아니에요", "다니엘 씨는 유키가 아니에요", "다니엘은 유키 씨가 아녜요", "다니엘 씨는 유키가 아녜요"}},
		{"a decoy that is good Korean", []string{"메이는 학생이에요."}, `["메이가"]`, []string{"메이가 학생이에요"}},
		{"decoys that are not", []string{"메이는 학생이에요."}, `["메이은","메이이","메이도","학생예요"]`, nil},
		{"저가 is no word", []string{"저는 학생이에요.", "전 학생이에요."}, `["저가"]`, nil},
	} {
		l := seed.Lesson{Exercises: []seed.Exercise{
			{Kind: seed.KindSentence, Answer: c.answer, Payload: []byte(`{"decoys":` + c.decoys + `}`)},
			// Of another kind, and none of this one's business.
			{Kind: seed.KindFillBlank, Prompt: "___, 학생이에요.", Answer: []string{"네"}},
		}}
		var got []string
		for _, u := range Sentences([]seed.Lesson{l}) {
			got = append(got, u.Text)
		}
		if !slices.Equal(got, c.want) {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}
