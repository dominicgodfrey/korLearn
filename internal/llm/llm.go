// Package llm grades typed Korean answers with a local model.
//
// The contract with the rest of the app is a Rubric: a verdict, the specific
// mistakes, and a corrected sentence. Everything here exists to get a small
// local model to produce that reliably, because the failure mode is not a
// wrong grade — it is malformed JSON, and a study session that dies on a
// parse error is worse than one that grades generously.
//
// The model is a configuration value, not a decision baked into the code. What
// makes that safe is testdata/grading_golden.json: a fixed set of answers with
// known verdicts, run by go test, so swapping the model produces a number
// rather than a shrug.
package llm

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/dominicgodfrey/korLearn/internal/lexicon"
)

// Rubric is the grader's verdict on one answer.
//
// Feedback is in English and corrections are in Korean: the point of the
// feedback is to be understood immediately, and the point of the correction is
// to be the sentence you should have written.
type Rubric struct {
	// Comprehension reports whether the answer actually answers the question,
	// separately from whether it is well formed. Understanding the passage and
	// writing correct Korean are different skills and fail independently.
	Comprehension bool `json:"comprehension"`
	// GrammarIssues and VocabIssues are short English descriptions, one per
	// problem, empty when there are none.
	GrammarIssues []string `json:"grammarIssues"`
	VocabIssues   []string `json:"vocabIssues"`
	// Corrected is the answer rewritten in correct Korean, or the answer
	// unchanged when nothing needed fixing.
	Corrected string `json:"corrected"`
	// Score is 0 to 3: 0 wrong, 1 understood but badly written, 2 minor
	// errors, 3 correct.
	Score int `json:"score"`
}

// Correct reports whether the attempt counts as right. A 2 passes: minor
// errors in a full Korean sentence are a pass at this level, and grading them
// as failures would make every early chapter look like a disaster.
func (r Rubric) Correct() bool { return r.Score >= 2 }

// Client talks to Ollama's generate endpoint.
type Client struct {
	BaseURL string
	Model   string
	HTTP    *http.Client
	// GradeTimeout bounds one answer from start to finish, repairs included.
	// Zero means no limit beyond the request's own context.
	GradeTimeout time.Duration
}

// GradeTimeout is how long a learner waits before marking the answer
// themselves. Long enough for a cold model to load and reply; without it, a
// wedged Ollama held the question for the transport timeout times three.
const GradeTimeout = 90 * time.Second

func New(baseURL, model string) *Client {
	return &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		Model:   model,
		// Generous: a cold model loads from disk on the first request, and the
		// alternative to waiting is a study session that cannot grade at all.
		HTTP:         &http.Client{Timeout: 180 * time.Second},
		GradeTimeout: GradeTimeout,
	}
}

// Request is everything the grader needs to judge one answer.
type Request struct {
	Passage   string
	Question  string
	Reference string
	Answer    string
	// Lexicon is the Korean the learner has been taught. It is given to the
	// model so a correction cannot be written with vocabulary from a chapter
	// they have not reached — the same rule the rest of the app enforces.
	Lexicon []string
	// ContentWords is the part of the lexicon that carries meaning rather than
	// structure: nouns, verbs, numbers, and the like, with particles and
	// counters left out. Used to notice that a correction deleted one of the
	// learner's claims — see demoteOnDroppedClaim.
	ContentWords []string
}

// maxRepairs is how many times a malformed reply is sent back for repair.
//
// Two, because the first retry fixes the common case — a small model wrapping
// JSON in prose or a code fence — and a model that has failed twice is not
// having a bad day, it is failing at the task.
const maxRepairs = 2

// Settled reports whether an answer is wrong without asking the model: it holds
// no Hangul where the model answer is Korean. Where that explains something in
// English ("How is 합니다 said, and why?") so may the learner, and only an answer
// that says nothing is settled. The question doesn't tell them apart: "Which
// word means 'milk'?" is asked in English and wants 우유.
func Settled(req Request) bool {
	if english.MatchString(req.Reference) {
		return !strings.ContainsFunc(req.Answer, unicode.IsLetter)
	}
	return len(lexicon.Tokens(req.Answer)) == 0
}

// english matches a word of English, not the single letters that name a sound.
var english = regexp.MustCompile(`[A-Za-z]{2}`)

// Grade returns the rubric for one answer.
func (c *Client) Grade(ctx context.Context, req Request) (Rubric, error) {
	// Settle what does not need judgement before spending a round trip on it.
	// Measured against the golden set, the model scored an empty answer, a
	// romanized one, and a line of English instructions at 2 or 3 — it
	// silently repairs the input and grades the repair. Whether any Hangul was
	// typed at all is a fact, so it is decided here.
	if Settled(req) {
		return Rubric{
			Comprehension: false,
			GrammarIssues: []string{"The answer is not written in Korean."},
			VocabIssues:   []string{},
			Corrected:     req.Reference,
			Score:         0,
		}, nil
	}

	if c.GradeTimeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, c.GradeTimeout)
		defer cancel()
	}

	prompt := buildPrompt(req)

	var lastErr error
	for attempt := 0; attempt <= maxRepairs; attempt++ {
		raw, err := c.generate(ctx, prompt)
		if err != nil {
			// A transport failure is not something a reworded prompt fixes.
			return Rubric{}, err
		}

		rubric, err := parseRubric(raw)
		if err == nil {
			rubric = demoteOnPolarityFlip(req.Answer, rubric)
			rubric = demoteOnDroppedClaim(req, rubric)
			// Without comprehension the prompt allows only a 0. The model does
			// not always follow through, and the card must not say both
			// "Correct" and "Doesn't answer the question".
			if !rubric.Comprehension {
				rubric.Score = 0
			}
			return rubric, nil
		}
		lastErr = err

		// Hand the model its own broken output and the specific complaint.
		// Asking again unchanged mostly reproduces the same mistake.
		prompt = repairPrompt(buildPrompt(req), raw, err)
	}
	return Rubric{}, fmt.Errorf("grader did not return usable JSON after %d attempts: %w", maxRepairs+1, lastErr)
}

// Available reports whether the model is loaded and reachable, so the UI can
// say "the grader is not running" instead of failing on the first answer.
func (c *Client) Available(ctx context.Context) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.BaseURL+"/api/tags", nil)
	if err != nil {
		return err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("ollama unreachable at %s: %w", c.BaseURL, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("ollama returned %s", resp.Status)
	}

	var body struct {
		Models []struct {
			Name string `json:"name"`
		} `json:"models"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return fmt.Errorf("decode model list: %w", err)
	}
	for _, m := range body.Models {
		// Ollama lists a model pulled without a tag as name:latest.
		if m.Name == c.Model || m.Name == c.Model+":latest" {
			return nil
		}
	}
	return fmt.Errorf("model %q is not pulled; run: ollama pull %s", c.Model, c.Model)
}

// generate sends one prompt and returns the model's raw reply.
func (c *Client) generate(ctx context.Context, prompt string) (string, error) {
	body, err := json.Marshal(map[string]any{
		"model":  c.Model,
		"prompt": prompt,
		"stream": false,
		// Ollama's JSON mode constrains sampling to valid JSON. It is not a
		// guarantee about the shape, only the syntax, which is why parsing is
		// still defensive — but it removes most of the prose wrapping.
		"format": "json",
		// Reading a passage and writing an answer takes longer than Ollama's
		// default five minutes often enough that the next grade would wait
		// for the model to load again.
		"keep_alive": "30m",
		"options": map[string]any{
			// Grading the same answer twice should not give two verdicts.
			"temperature": 0,
			"num_predict": 512,
		},
	})
	if err != nil {
		return "", err
	}

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/api/generate", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	httpReq.Header.Set("Content-Type", "application/json")

	resp, err := c.HTTP.Do(httpReq)
	if err != nil {
		return "", fmt.Errorf("ollama unreachable at %s: %w", c.BaseURL, err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		detail, _ := io.ReadAll(io.LimitReader(resp.Body, 2048))
		return "", fmt.Errorf("ollama returned %s: %s", resp.Status, bytes.TrimSpace(detail))
	}

	var out struct {
		Response string `json:"response"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&out); err != nil {
		return "", fmt.Errorf("decode ollama response: %w", err)
	}
	return out.Response, nil
}

// yes and no are the answer-initial polarity markers. 아니에요 is deliberately
// absent: it is the negative copula, which can appear in a perfectly
// affirmative answer, and treating it as "no" would flip correct answers.
var (
	yes = []string{"네", "예"}
	no  = []string{"아니요", "아니오", "아뇨"}
)

// demoteOnPolarityFlip scores an answer 0 when the correction reverses its
// yes/no.
//
// Measured on the golden set: the model reads 네 where the passage requires
// 아니요, writes the right correction, names no issues, and scores it 2 anyway.
// Its analysis is right and only the number is wrong — so the number is taken
// away from it here. Comparing two short strings for 네 versus 아니요 is exact,
// which is the whole reason this is not another paragraph of prompt.
func demoteOnPolarityFlip(answer string, r Rubric) Rubric {
	flipped := (hasAny(answer, yes) && hasAny(r.Corrected, no)) ||
		(hasAny(answer, no) && hasAny(r.Corrected, yes))
	if !flipped || r.Score == 0 {
		return r
	}

	r.Score = 0
	r.Comprehension = false
	r.GrammarIssues = append(r.GrammarIssues,
		"The answer says the opposite of what the passage says.")
	return r
}

// hasAny reports whether text opens with one of the given markers. Anchored to
// the start because 네 and 예 turn up inside ordinary words — 선생님, 예요 —
// and a substring search would see polarity in half the answers in the app.
func hasAny(text string, markers []string) bool {
	trimmed := strings.TrimLeft(strings.TrimSpace(text), "\"'“‘")
	for _, m := range markers {
		if strings.HasPrefix(trimmed, m) {
			// Only when it stands alone as the opening word, so 네가 or
			// 예의 are not read as an answer of "yes".
			rest := strings.TrimPrefix(trimmed, m)
			next, _ := utf8.DecodeRuneInString(rest)
			if rest == "" || unicode.IsSpace(next) || unicode.IsPunct(next) {
				return true
			}
		}
	}
	return false
}

// demoteOnDroppedClaim scores an answer 0 when the correction replaced one of the
// words the learner asserted.
//
// The observation this rests on is that the model's analysis is reliable while
// its scoring is not: on the golden set it reads 일본 where the passage says
// 중국, writes a correction saying 중국, and then scores the answer 2. If
// putting the sentence right meant swapping a taught content word for another, the
// answer claimed something it should not have, whatever number came back.
//
// Both halves are needed. A correction that only ADDS words is usually filling
// out a terse answer, and one that only DROPS them has shortened a true one.
// Neither is a mistake, and failing a correct answer is the worse error.
func demoteOnDroppedClaim(req Request, r Rubric) Rubric {
	if r.Score < 2 {
		return r
	}

	asserted := withoutDenials(digits(req.Answer))
	// Said by the model answer too, so it cannot be what was wrong: the
	// correction was only shorter.
	expected := withoutDenials(digits(req.Reference))
	// "일본 사람이 아니에요" in the correction does not keep the claim either.
	corrected := withoutDenials(digits(r.Corrected))
	var dropped []string
	for _, word := range req.ContentWords {
		// One-syllable entries are skipped: they turn up inside unrelated
		// words constantly, and a false demotion punishes a correct answer,
		// which is far worse than the lenient grade it would be replacing.
		// 사람 is skipped because the word beside it makes the claim.
		if len([]rune(word)) < 2 || word == "사람" {
			continue
		}
		// The correction only has to contain the word: it may join two words
		// or misspell an ending, and neither takes the claim back.
		if claims(asserted, word) && !strings.Contains(corrected, word) && !claims(expected, word) {
			dropped = append(dropped, word)
		}
	}
	if len(dropped) == 0 || !addsWord(asserted, corrected) {
		return r
	}

	r.Score = 0
	r.Comprehension = false
	r.VocabIssues = append(r.VocabIssues,
		// The word may well be in the passage, said of someone else.
		"Not what the passage says: "+strings.Join(dropped, ", ")+".")
	return r
}

// spelled matches a year or a lesson whose number is written in Hangul or set
// apart: 이학년, 이 학년, 2 학년. 사과 written together is an apple.
var spelled = regexp.MustCompile(`(^|[^가-힣\d])(?:([일이삼사]|\d+)\s*학년|([일이삼]|사\s|\d+)\s*과)`)

// digits writes those the one way the word list does, 2학년, since to the model
// and the learner they are the same word.
func digits(text string) string {
	return spelled.ReplaceAllStringFunc(text, func(m string) string {
		m = strings.NewReplacer("일", "1", "이", "2", "삼", "3", "사", "4").Replace(m)
		at := strings.IndexAny(m, "0123456789")
		return m[:at] + strings.Join(strings.Fields(m[at:]), "")
	})
}

// addsWord reports whether corrected says something asserted does not: a word
// whose first two syllables, enough to tell stems apart whatever ending follows,
// are nowhere in it. Yes and no are demoteOnPolarityFlip's business, and who an
// answer is about (메이 씨) or that they are a person (사람) is no correction.
func addsWord(asserted, corrected string) bool {
	said := strings.Join(strings.Fields(asserted), "")
	toks := lexicon.Tokens(corrected)
	for i, tok := range toks {
		r := []rune(tok)
		name := strings.HasPrefix(tok, "씨") || i+1 < len(toks) && strings.HasPrefix(toks[i+1], "씨")
		if len(r) < 2 || name || strings.HasPrefix(tok, "사람") || slices.Contains(no, tok) {
			continue
		}
		if !strings.Contains(said, string(r[:2])) {
			return true
		}
	}
	return false
}

// denial matches a clause's 아니다: 아니에요, 아닙니다, 아니고, and not the 아니요
// or 아뇨 that opens an answer.
var denial = regexp.MustCompile(`아니(?:[^요오\s,]|$)|아닙|아녜|아닌`)

// sentenceEnd also ends one after its 아니에요, for an answer with no full stops.
var sentenceEnd = regexp.MustCompile(`[.!?。！？]+|(아니에요|아니예요|아닙니다|아녜요|아니고|아니라)`)

// withoutDenials drops the sentences that say what something is not. "일본
// 사람이 아니에요" does not claim 일본, and a correction may leave it out.
func withoutDenials(answer string) string {
	var out []string
	for _, s := range strings.Split(sentenceEnd.ReplaceAllString(answer, "$1\n"), "\n") {
		if !denial.MatchString(s) {
			out = append(out, s)
		}
	}
	return strings.Join(out, ". ")
}

// wholeSentence is the length, in syllables, past which a token is a sentence
// typed without spaces rather than a word with its endings.
const wholeSentence = 8

// claims reports whether text uses word as a word: at the start of a token,
// where Korean puts the stem, rather than anywhere inside one. A sentence typed
// with no spaces is one long token, so there it may stand anywhere.
//
// 아이에요 is the one exception: it is a misspelled 아니에요 far more often
// than it is a claim about a child, whose copula would be 예요.
func claims(text, word string) bool {
	for _, tok := range lexicon.Tokens(text) {
		if rest, ok := strings.CutPrefix(tok, word); ok && !(word == "아이" && strings.HasPrefix(rest, "에요")) {
			return true
		}
		if word != "아이" && utf8.RuneCountInString(tok) >= wholeSentence && strings.Contains(tok, word) {
			return true
		}
	}
	return false
}
