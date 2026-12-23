package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// fakeOllama replies with the given strings in order, one per request, and
// records the prompts it was sent.
func fakeOllama(t *testing.T, replies ...string) (*Client, *[]string) {
	t.Helper()
	var prompts []string
	var n int

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/tags" {
			json.NewEncoder(w).Encode(map[string]any{
				"models": []map[string]string{{"name": "test-model"}},
			})
			return
		}
		var body struct {
			Prompt string `json:"prompt"`
		}
		json.NewDecoder(r.Body).Decode(&body)
		prompts = append(prompts, body.Prompt)

		reply := ""
		if n < len(replies) {
			reply = replies[n]
		}
		n++
		json.NewEncoder(w).Encode(map[string]string{"response": reply})
	}))
	t.Cleanup(srv.Close)

	return New(srv.URL, "test-model"), &prompts
}

const goodReply = `{"comprehension":true,"grammarIssues":["missing 은/는"],"vocabIssues":[],"corrected":"저는 학생이에요.","score":2}`

func TestGrade(t *testing.T) {
	c, prompts := fakeOllama(t, goodReply)

	r, err := c.Grade(context.Background(), Request{
		Question: "학생이에요?", Reference: "네, 학생이에요.", Answer: "저 학생이에요",
	})
	if err != nil {
		t.Fatalf("Grade: %v", err)
	}
	if r.Score != 2 || !r.Correct() {
		t.Errorf("rubric = %+v; a 2 should pass", r)
	}
	if len(r.GrammarIssues) != 1 {
		t.Errorf("grammarIssues = %v", r.GrammarIssues)
	}
	if len(*prompts) != 1 {
		t.Errorf("sent %d prompts, want 1", len(*prompts))
	}
}

// The point of the repair loop: a small model wrapping its JSON in an apology
// should cost a round trip, not the answer.
func TestGradeRepairsMalformedReply(t *testing.T) {
	c, prompts := fakeOllama(t, "I'm sorry, I can't do that.", goodReply)

	r, err := c.Grade(context.Background(), Request{Question: "q", Reference: "r", Answer: "저는 학생이에요."})
	if err != nil {
		t.Fatalf("Grade: %v", err)
	}
	if r.Score != 2 {
		t.Errorf("score = %d, want 2", r.Score)
	}
	if len(*prompts) != 2 {
		t.Fatalf("sent %d prompts, want 2", len(*prompts))
	}
	if !strings.Contains((*prompts)[1], "I'm sorry, I can't do that.") {
		t.Error("the repair prompt does not show the model its broken reply")
	}
}

// A model failing repeatedly must surface as an error rather than as a
// fabricated grade written into permanent history.
func TestGradeGivesUpAfterRepeatedGarbage(t *testing.T) {
	c, prompts := fakeOllama(t, "no", "still no", "nope", goodReply)

	_, err := c.Grade(context.Background(), Request{Question: "q", Reference: "r", Answer: "저는 학생이에요."})
	if err == nil {
		t.Fatal("Grade succeeded on garbage, want an error")
	}
	if !strings.Contains(err.Error(), "usable JSON") {
		t.Errorf("error = %v", err)
	}
	if len(*prompts) != maxRepairs+1 {
		t.Errorf("sent %d prompts, want %d", len(*prompts), maxRepairs+1)
	}
}

// A transport failure is not something a reworded prompt fixes, so it must not
// burn the repair budget.
func TestGradeDoesNotRetryTransportFailures(t *testing.T) {
	c := New("http://127.0.0.1:1", "test-model")

	if _, err := c.Grade(context.Background(), Request{Question: "q", Reference: "r", Answer: "저는 학생이에요."}); err == nil {
		t.Fatal("Grade succeeded against a dead port")
	} else if !strings.Contains(err.Error(), "unreachable") {
		t.Errorf("error = %v, want it to name the connection problem", err)
	}
}

func TestAvailable(t *testing.T) {
	c, _ := fakeOllama(t)
	if err := c.Available(context.Background()); err != nil {
		t.Errorf("Available: %v", err)
	}

	c.Model = "not-pulled"
	err := c.Available(context.Background())
	if err == nil {
		t.Fatal("Available succeeded for a model that is not pulled")
	}
	// The message has to say what to do about it; this is a localhost tool and
	// the user is the one who runs the pull.
	if !strings.Contains(err.Error(), "ollama pull not-pulled") {
		t.Errorf("error = %v, want it to name the fix", err)
	}
}

// Whether the learner typed any Korean at all is a fact, not a judgement, so it
// is settled without a round trip. The model was measured scoring an empty
// answer and a line of English at 2 and 3 — it repairs the input and grades the
// repair.
func TestGradeRejectsNonKoreanWithoutAsking(t *testing.T) {
	c, prompts := fakeOllama(t, goodReply)

	for _, answer := range []string{"", "   ", "...", "No, he is a freshman.", "ne, hakseng-ieyo"} {
		r, err := c.Grade(context.Background(), Request{
			Question: "학생이에요?", Reference: "네, 학생이에요.", Answer: answer,
		})
		if err != nil {
			t.Fatalf("%q: %v", answer, err)
		}
		if r.Correct() || r.Score != 0 {
			t.Errorf("%q scored %d, want 0", answer, r.Score)
		}
		if r.Corrected != "네, 학생이에요." {
			t.Errorf("%q: corrected = %q, want the reference answer", answer, r.Corrected)
		}
	}
	if len(*prompts) != 0 {
		t.Errorf("asked the model %d times about text with no Korean in it", len(*prompts))
	}

	// A single Hangul syllable is still Korean and must reach the model.
	if _, err := c.Grade(context.Background(), Request{
		Question: "학생이에요?", Reference: "네, 학생이에요.", Answer: "네",
	}); err != nil {
		t.Fatal(err)
	}
	if len(*prompts) != 1 {
		t.Errorf("Korean text did not reach the model")
	}
}

// The model's analysis is reliable and its scoring is not, so two verdicts are
// taken away from it. Both are exact string facts about what it already wrote,
// which is the only reason they belong in code rather than in the prompt.
func TestDemoteOnPolarityFlip(t *testing.T) {
	pass := Rubric{Score: 2, Comprehension: true, Corrected: "아니요, 1학년이에요."}

	got := demoteOnPolarityFlip("네, 2학년이에요.", pass)
	if got.Score != 0 || got.Comprehension {
		t.Errorf("네 corrected to 아니요 scored %d, want 0", got.Score)
	}

	// The other direction too.
	got = demoteOnPolarityFlip("아니요, 학생이에요.", Rubric{Score: 3, Corrected: "네, 학생이에요."})
	if got.Score != 0 {
		t.Errorf("아니요 corrected to 네 scored %d, want 0", got.Score)
	}

	// Agreement is left alone.
	keep := Rubric{Score: 2, Comprehension: true, Corrected: "네, 한국 사람이에요."}
	if got := demoteOnPolarityFlip("네, 한국 사람이예요.", keep); got.Score != 2 {
		t.Errorf("matching polarity scored %d, want the model's 2", got.Score)
	}

	// 아니에요 is the negative copula, not a "no". An affirmative answer whose
	// correction happens to contain it must not be flipped to zero.
	notNo := Rubric{Score: 3, Corrected: "네, 한국 사람이 아니에요."}
	if got := demoteOnPolarityFlip("네, 한국 사람이 아니에요.", notNo); got.Score != 3 {
		t.Errorf("아니에요 was read as 아니요: scored %d, want 3", got.Score)
	}

	// 네 and 예 turn up inside ordinary words; only a standalone opener counts.
	inWord := Rubric{Score: 3, Corrected: "아니요, 선생님이 아니에요."}
	if got := demoteOnPolarityFlip("선생님이에요.", inWord); got.Score != 3 {
		t.Errorf("네 inside 선생님 was read as polarity: scored %d, want 3", got.Score)
	}
}

func TestDemoteOnDroppedClaim(t *testing.T) {
	req := Request{
		Answer:       "아니요, 영국 사람이 아니에요. 일본 사람이에요.",
		ContentWords: []string{"영국", "일본", "중국", "사람", "학생", "저"},
	}
	dropped := Rubric{Score: 2, Comprehension: true, Corrected: "아니요, 영국 사람이 아니에요. 중국 사람이에요."}

	got := demoteOnDroppedClaim(req, dropped)
	if got.Score != 0 || got.Comprehension {
		t.Errorf("a correction that deleted 일본 scored %d, want 0", got.Score)
	}
	if len(got.VocabIssues) == 0 {
		t.Error("the demotion did not say which claim was dropped")
	}

	// Adding words is filling out a terse answer, not fixing a wrong claim.
	// Demoting on it would fail every correct short answer in the app.
	terse := Request{
		Answer:       "아니요, 1학년이에요.",
		ContentWords: []string{"1학년", "2학년", "학생"},
	}
	expanded := Rubric{Score: 3, Comprehension: true, Corrected: "아니요, 2학년이 아니에요. 1학년이에요."}
	if got := demoteOnDroppedClaim(terse, expanded); got.Score != 3 {
		t.Errorf("an expanded correction scored %d, want the model's 3", got.Score)
	}

	// One-syllable entries are skipped: they appear inside unrelated words, and
	// a false demotion punishes a correct answer.
	short := Request{Answer: "저는 학생이에요.", ContentWords: []string{"저", "이"}}
	if got := demoteOnDroppedClaim(short, Rubric{Score: 3, Corrected: "학생이에요."}); got.Score != 3 {
		t.Errorf("a one-syllable word triggered a demotion: scored %d", got.Score)
	}

	// Nothing to do when the model already failed it.
	already := Rubric{Score: 0, Corrected: "아니요, 중국 사람이에요."}
	if got := demoteOnDroppedClaim(req, already); got.Score != 0 || len(got.VocabIssues) != 0 {
		t.Error("an already-failed rubric was modified")
	}
}

// A right answer must not be recorded as wrong because the model left the
// score out of its reply.
func TestGradeRepairsMissingScore(t *testing.T) {
	for _, bad := range []string{
		`{"comprehension":true,"grammarIssues":[],"vocabIssues":[],"corrected":"네."}`,
		`{"comprehension":true,"grammarIssues":[],"vocabIssues":[],"corrected":"네.","score":null}`,
	} {
		c, prompts := fakeOllama(t, bad, goodReply)
		r, err := c.Grade(context.Background(), Request{Question: "?", Reference: "네.", Answer: "네"})
		if err != nil || r.Score != 2 || len(*prompts) != 2 {
			t.Errorf("reply %s: rubric %+v, err %v, %d prompts", bad, r, err, len(*prompts))
		}
	}
}

func TestGradeGivesUpOnAHungModel(t *testing.T) {
	release := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-release }))
	defer srv.Close()
	defer close(release)

	c := New(srv.URL, "test-model")
	c.GradeTimeout = 50 * time.Millisecond
	start := time.Now()
	if _, err := c.Grade(context.Background(), Request{Question: "?", Reference: "네.", Answer: "네"}); err == nil {
		t.Error("a model that never answers graded something")
	}
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("gave up after %s", took)
	}
}

func TestAvailableAcceptsUntaggedName(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"models":[{"name":"gemma3:latest"}]}`))
	}))
	defer srv.Close()
	if err := New(srv.URL, "gemma3").Available(context.Background()); err != nil {
		t.Error(err)
	}
	if err := New(srv.URL, "gemma").Available(context.Background()); err == nil {
		t.Error("a different model was accepted")
	}
}

func TestDroppedClaimMatchesWholeStems(t *testing.T) {
	req := func(answer string) Request {
		return Request{Answer: answer, ContentWords: []string{"아이", "일본", "학생", "1학년"}}
	}
	// 아이에요 is a misspelled 아니에요, not a claim about a child.
	if got := demoteOnDroppedClaim(req("2학년이 아이에요."), Rubric{Score: 2, Corrected: "2학년이 아니에요."}); got.Score != 2 {
		t.Errorf("typo demoted to %d: %v", got.Score, got.VocabIssues)
	}
	for answer, corrected := range map[string]string{
		"일본 사람이에요.": "중국 사람이에요.",
		"1학년이에요.":   "2학년이에요.",
		"아이예요.":     "학생이에요.",
	} {
		if got := demoteOnDroppedClaim(req(answer), Rubric{Score: 2, Corrected: corrected}); got.Score != 0 {
			t.Errorf("%s corrected to %s kept score %d", answer, corrected, got.Score)
		}
	}
	// A slip or a joined word in the correction does not make the claim wrong.
	kept := Request{Answer: "1과는 인사예요. 생일 파티예요.", ContentWords: []string{"인사", "파티"}}
	if got := demoteOnDroppedClaim(kept, Rubric{Score: 3, Corrected: "1과는 인사에요. 생일파티예요."}); got.Score != 3 {
		t.Errorf("a right answer was demoted to %d: %v", got.Score, got.VocabIssues)
	}
	wrong := Request{Answer: "1과는 영어에요.", ContentWords: []string{"영어"}}
	if got := demoteOnDroppedClaim(wrong, Rubric{Score: 3, Corrected: "1과는 인사예요."}); got.Score != 0 {
		t.Errorf("a wrong answer with a misspelled ending kept score %d", got.Score)
	}
	if got := demoteOnPolarityFlip("아뇨, 학생이에요.", Rubric{Score: 2, Corrected: "네, 학생이에요."}); got.Score != 0 {
		t.Errorf("아뇨 against 네 kept score %d", got.Score)
	}
}

// The model sometimes shortens a right answer while correcting it. What it left
// out was a denial or the topic, and neither is a claim it took back.
func TestShortenedCorrectionsAreNotWrongAnswers(t *testing.T) {
	words := []string{"일본", "중국", "사람", "이름", "학생"}
	const chinese = "아니요, 일본 사람이 아니에요. 중국 사람이에요."
	const kevin = "케빈이에요. 미국 학생 이름은 케빈이에요."
	words = append(words, "미국", "2학년", "3학년", "4학년", "사과")
	for _, c := range []struct {
		reference, answer, corrected string
		want                         int
	}{
		{chinese, "아니요, 일본 사람이 아니에요. 중국 사람이에요.", "아니요, 중국 사람이에요.", 3},
		{chinese, "아니요 일본 사람이 아니에요 중국 사람이에요", "중국 사람이에요.", 3},
		{kevin, "이름은 케빈이에요.", "케빈이에요.", 3},
		{kevin, "이름이 케빈이에요.", "케빈이에요.", 3},
		{kevin, kevin, "케빈이에요.", 3},
		// Still wrong: the claim itself was taken out.
		{chinese, "네, 일본 사람이에요.", "중국 사람이에요.", 0},
		{chinese, "아니요 중국 사람이 아니에요 일본 사람이에요", "아니요, 중국 사람이에요.", 0},
		{chinese, "메이씨는일본사람이에요.", "메이 씨는 중국 사람이에요.", 0},
		{kevin, "중국 학생이에요.", "케빈이에요.", 0},
		{chinese, "중국 사람이 아니라 일본 사람이에요.", "중국 사람이에요.", 0},
		// The question copied back, or its opposite, corrected in full.
		{chinese, "메이 씨는 일본 사람이에요?", chinese, 0},
		{chinese, "아니요, 중국 사람이 아니에요. 일본 사람이에요.", chinese, 0},
		// Right, in other words than the model answer's.
		{"네, 메이 씨도 1학년이에요.", "네, 1학년 학생이에요.", "네, 메이 씨도 1학년이에요.", 3},
		{"아니요, 중국 사람이 아니에요. 미국 사람이에요.", "아니요, 케빈 씨는 미국 학생이에요.", "아니요, 중국 사람이 아니에요. 미국 사람이에요.", 3},
		// A year is the same word however its number is written.
		{"아니요, 1학년이 아니에요. 2학년이에요.", "아니요, 삼학년이에요.", "아니요, 2학년이에요.", 0},
		{"아니요, 1학년이 아니에요. 2학년이에요.", "아니요, 3 학년이에요.", "아니요, 2학년이에요.", 0},
		{"아니요, 1학년이 아니에요. 2학년이에요.", "아니요, 이학년 학생이에요.", "아니요, 2학년이에요.", 3},
		{"네, 4학년이에요.", "네, 지민 씨는 사 학년이에요.", "네, 4학년이에요.", 3},
		{"1과는 인사예요.", "사과예요.", "인사예요.", 0},
		{"케빈이에요.", "미국 사람 이름은 케빈이에요.", "미국 학생 이름은 케빈이에요.", 3},
		// Everything in it is true; the correction is only shorter.
		{"아니요, 학생이 아니에요. 영어 선생님이에요.", "아니요, 미국 사람이에요. 영어 선생님이에요.", "아니요, 영어 선생님이에요.", 3},
		{"네, 4학년이에요.", "네, 지민 씨는 4학년 학생이에요.", "네, 4학년이에요.", 3},
	} {
		got := demoteOnDroppedClaim(Request{Reference: c.reference, Answer: c.answer, ContentWords: words},
			Rubric{Score: 3, Comprehension: true, Corrected: c.corrected})
		if got.Score != c.want {
			t.Errorf("%s corrected to %s scored %d, want %d %v", c.answer, c.corrected, got.Score, c.want, got.VocabIssues)
		}
	}
}

// Only a Korean model answer settles an answer with no Hangul as wrong.
func TestSettled(t *testing.T) {
	for _, c := range []struct {
		reference, answer string
		want              bool
	}{
		{"케빈이에요.", "Kevin", true},
		{"우유", "milk", true},
		{"우유", "uyu", true},
		{"숲 (p), 낮 (t)", "p, t", true},
		{"우유", "", true},
		{"케빈이에요.", "케빈이에요.", false},
		{"[함니다]: final ㅂ before ㄴ becomes ㅁ.", "hamnida: the b becomes m before n", false},
		{"[함니다]: final ㅂ before ㄴ becomes ㅁ.", " ?! ", true},
	} {
		if got := Settled(Request{Reference: c.reference, Answer: c.answer}); got != c.want {
			t.Errorf("Settled(%q, %q) = %v", c.reference, c.answer, got)
		}
	}
}

// An answer to some other question is a 0, whatever number came with it.
func TestNoComprehensionIsZero(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		json.NewEncoder(w).Encode(map[string]string{"response": strings.Replace(goodReply, "true", "false", 1)})
	}))
	defer srv.Close()
	r, err := New(srv.URL, "m").Grade(context.Background(), Request{Question: "누구예요?", Reference: "저는 학생이에요.", Answer: "몰라요."})
	if err != nil || r.Score != 0 {
		t.Errorf("scored %d, %v", r.Score, err)
	}
}
