package llm

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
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
