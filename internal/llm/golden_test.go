package llm

import (
	"context"
	"encoding/json"
	"flag"
	"os"
	"testing"
	"time"
)

// The golden set is the only thing that makes the model a configuration value
// rather than a guess. It runs against a real local model, so it is skipped
// unless one is reachable — an ordinary `go test ./...` needs neither Ollama
// nor a 5GB download.
//
//	go test ./internal/llm -run Golden -v
//	go test ./internal/llm -run Golden -v -llm.model qwen3:8b
var (
	goldenModel = flag.String("llm.model", "exaone3.5:7.8b", "model to grade with")
	goldenURL   = flag.String("llm.url", "http://localhost:11434", "ollama base URL")
	// The floor, not the target. exaone3.5:7.8b measures 97% and repeats it;
	// 90% leaves room for a model release to drift without crying wolf, while
	// still catching a prompt change that undoes any of the work behind it.
	goldenFloor = flag.Float64("llm.floor", 0.90, "minimum share of cases that must match")
)

type goldenFile struct {
	Lexicon []string `json:"lexicon"`
	// Particles are removed from the content words, the same way the API
	// filters the lexicon by part of speech before handing it to the grader.
	Particles []string `json:"particles"`
	Cases     []struct {
		Name        string `json:"name"`
		Question    string `json:"question"`
		Reference   string `json:"reference"`
		Answer      string `json:"answer"`
		WantCorrect bool   `json:"wantCorrect"`
		Note        string `json:"note"`
	} `json:"cases"`
}

func TestGoldenGradingSet(t *testing.T) {
	data, err := os.ReadFile("../../testdata/grading_golden.json")
	if err != nil {
		t.Fatal(err)
	}
	var golden goldenFile
	if err := json.Unmarshal(data, &golden); err != nil {
		t.Fatalf("parse golden set: %v", err)
	}
	if len(golden.Cases) == 0 {
		t.Fatal("golden set is empty")
	}

	particle := make(map[string]bool, len(golden.Particles))
	for _, p := range golden.Particles {
		particle[p] = true
	}
	var content []string
	for _, w := range golden.Lexicon {
		if !particle[w] {
			content = append(content, w)
		}
	}

	client := New(*goldenURL, *goldenModel)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()

	if err := client.Available(ctx); err != nil {
		t.Skipf("no local grader: %v", err)
	}

	var matched, failedToGrade int
	start := time.Now()

	for _, tc := range golden.Cases {
		rubric, err := client.Grade(ctx, Request{
			Question:     tc.Question,
			Reference:    tc.Reference,
			Answer:       tc.Answer,
			Lexicon:      golden.Lexicon,
			ContentWords: content,
		})
		if err != nil {
			// Distinguished from a wrong verdict on purpose: a grader that
			// cannot produce JSON is a different problem from one with poor
			// judgement, and they get fixed in different places.
			failedToGrade++
			t.Errorf("%s: grading failed: %v", tc.Name, err)
			continue
		}

		if rubric.Correct() == tc.WantCorrect {
			matched++
			continue
		}
		t.Logf("MISS %-40s want correct=%v, got score=%d comprehension=%v\n"+
			"      answer:    %s\n      corrected: %s\n      issues:    %v %v",
			tc.Name, tc.WantCorrect, rubric.Score, rubric.Comprehension,
			tc.Answer, rubric.Corrected, rubric.GrammarIssues, rubric.VocabIssues)
	}

	rate := float64(matched) / float64(len(golden.Cases))
	t.Logf("%s: %d/%d cases matched (%.0f%%), %d failed to grade, %s total, %s per case",
		*goldenModel, matched, len(golden.Cases), rate*100, failedToGrade,
		time.Since(start).Round(time.Second),
		(time.Since(start) / time.Duration(len(golden.Cases))).Round(time.Millisecond))

	if rate < *goldenFloor {
		t.Errorf("match rate %.0f%% is below the %.0f%% floor", rate*100, *goldenFloor*100)
	}
}
