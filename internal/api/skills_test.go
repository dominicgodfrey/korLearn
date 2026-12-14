package api

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/dominicgodfrey/korLearn/internal/seed"
	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

// newSkillServer loads one lesson whose exercises all lean on the 어/아 form,
// and a skill map that says so.
func newSkillServer(t *testing.T) *httptest.Server {
	t.Helper()
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })

	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion, Book: "Fixture Book", LessonNo: 1, Position: 1,
		Title: "Fixture", Intro: "Fixture intro.",
		Vocab: []seed.Vocab{{Korean: "가다", English: []string{"go"}, POS: "verb"}},
		GrammarPoints: []seed.GrammarPoint{
			{ID: "eodo", Title: "~어도 되다", Example: seed.Example{Korean: "가도 돼요.", English: "You may go."}},
		},
		Exercises: []seed.Exercise{
			{Kind: seed.KindFillBlank, Skills: []string{"eo-a"}, Prompt: "먹다 → ___", Answer: []string{"먹어요"}},
			{Kind: seed.KindFillBlank, GrammarPoint: "eodo", Skills: []string{"eodo", "eo-a"}, Prompt: "먹___ 돼요", Answer: []string{"어도"}},
		},
	}
	list := []skills.Skill{
		{ID: "eo-a", Kind: skills.KindForm, Title: "어/아 form", Book: l.Book, Lesson: 1},
		{ID: "go", Kind: skills.KindVocab, Title: "verbs", Book: l.Book, Lesson: 1, Words: []string{"가다"}},
		{ID: "eodo", Kind: skills.KindGrammar, Title: "~어도 되다", Book: l.Book, Lesson: 1, Requires: []string{"eo-a"}},
	}
	g, err := skills.Resolve([]seed.Lesson{l}, list)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	// Twice: a reload must rebuild the link tables, not duplicate them.
	for range 2 {
		if err := db.LoadSkills(ctx, g); err != nil {
			t.Fatal(err)
		}
	}
	srv := httptest.NewServer(New(db, nil, nil).Routes())
	t.Cleanup(srv.Close)
	return srv
}

func TestSkillsEndpoint(t *testing.T) {
	srv := newSkillServer(t)

	var m SkillMap
	if code := get(t, srv, "/api/skills", &m); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	if len(m.Skills) != 3 || len(m.Diagnosis) != 0 {
		t.Fatalf("fresh map: %+v", m)
	}
	if m.Skills[2].Slug != "eodo" || len(m.Skills[2].Requires) != 1 || m.Skills[2].Items != 1 {
		t.Errorf("eodo row: %+v", m.Skills[2])
	}
	if m.Skills[0].Mastery.Status != skills.StatusUntested {
		t.Errorf("no attempts should be untested: %+v", m.Skills[0].Mastery)
	}

	// Miss both items, three sessions running: the form is the root cause.
	for range 3 {
		var s struct {
			ID int64 `json:"id"`
		}
		post(t, srv, "/api/sessions", `{"chapterId":1,"mode":"grammar"}`, &s)
		for item := 1; item <= 2; item++ {
			body := fmt.Sprintf(`{"sessionId":%d,"itemType":"exercise","itemId":%d,"stage":"typed","correct":false,"originalCorrect":false,"userAnswer":"x","rubric":null,"elapsedMs":0}`, s.ID, item)
			if code := post(t, srv, "/api/attempts", body, nil); code != http.StatusCreated {
				t.Fatalf("attempt status = %d", code)
			}
		}
	}

	get(t, srv, "/api/skills", &m)
	if len(m.Diagnosis) == 0 || m.Diagnosis[0].Skill.Skill != "eo-a" || m.Diagnosis[0].Kind != skills.FindingRoot {
		t.Fatalf("diagnosis = %+v", m.Diagnosis)
	}
	if len(m.Diagnosis[0].Explains) != 1 || m.Diagnosis[0].Explains[0] != "eodo" {
		t.Errorf("eo-a should explain eodo: %+v", m.Diagnosis[0])
	}

	var items []store.SkillItem
	if code := get(t, srv, "/api/skills/eo-a/items", &items); code != http.StatusOK {
		t.Fatalf("items status = %d", code)
	}
	if len(items) != 2 || !items[0].Primary || items[1].Primary {
		t.Errorf("eo-a items = %+v", items)
	}
}
