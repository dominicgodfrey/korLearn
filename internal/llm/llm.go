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
	"strings"
	"time"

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
}

func New(baseURL, model string) *Client {
	return &Client{
		BaseURL: strings.TrimRight(baseURL, "/"),
		Model:   model,
		// Generous: a cold model loads from disk on the first request, and the
		// alternative to waiting is a study session that cannot grade at all.
		HTTP: &http.Client{Timeout: 180 * time.Second},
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
}

// maxRepairs is how many times a malformed reply is sent back for repair.
//
// Two, because the first retry fixes the common case — a small model wrapping
// JSON in prose or a code fence — and a model that has failed twice is not
// having a bad day, it is failing at the task.
const maxRepairs = 2

// Grade returns the rubric for one answer.
func (c *Client) Grade(ctx context.Context, req Request) (Rubric, error) {
	// Settle what does not need judgement before spending a round trip on it.
	// Measured against the golden set, the model scored an empty answer, a
	// romanized one, and a line of English instructions at 2 or 3 — it
	// silently repairs the input and grades the repair. Whether any Hangul was
	// typed at all is a fact, so it is decided here.
	if len(lexicon.Tokens(req.Answer)) == 0 {
		return Rubric{
			Comprehension: false,
			GrammarIssues: []string{"The answer is not written in Korean."},
			VocabIssues:   []string{},
			Corrected:     req.Reference,
			Score:         0,
		}, nil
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
		if m.Name == c.Model {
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
