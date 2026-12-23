package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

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
			{Kind: seed.KindFillBlank, GrammarPoint: "eodo", Skills: []string{"eodo", "eo-a"}, Prompt: "먹___ 돼요", Answer: []string{"어도"}, English: "You may eat."},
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

func TestPracticeEndpoint(t *testing.T) {
	srv := newSkillServer(t)

	var p Practice
	if code := get(t, srv, "/api/practice?skill=eodo", &p); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	// Untested foundation first, then the target.
	if len(p.Steps) != 2 || p.Steps[0].Skill != "eo-a" || p.Steps[1].Skill != "eodo" {
		t.Fatalf("steps = %+v", p.Steps)
	}
	if p.Steps[1].Items[0].Prompt != "먹___ 돼요" || p.Steps[1].Items[0].Answer[0] != "어도" {
		t.Errorf("item = %+v", p.Steps[1].Items[0])
	}
	if code := get(t, srv, "/api/practice?skill=nope", nil); code != http.StatusNotFound {
		t.Errorf("unknown skill status = %d", code)
	}
	if code := get(t, srv, "/api/skills/nope/items", nil); code != http.StatusNotFound {
		t.Errorf("items of an unknown skill status = %d, want 404", code)
	}

	// A practice session has no chapter.
	var s struct {
		ID int64 `json:"id"`
	}
	if code := post(t, srv, "/api/sessions", `{"mode":"skill_practice"}`, &s); code != http.StatusCreated {
		t.Fatalf("create practice session = %d", code)
	}
	post(t, srv, "/api/attempts", fmt.Sprintf(`{"sessionId":%d,"itemType":"exercise","itemId":1,"stage":"typed","correct":false,"originalCorrect":false,"userAnswer":"x","rubric":null,"elapsedMs":0}`, s.ID), nil)

	var items []store.SkillItem
	get(t, srv, "/api/skills/eo-a/items", &items)
	if items[0].Record.Attempts != 1 || items[0].Record.LastCorrect == nil || *items[0].Record.LastCorrect {
		t.Errorf("record = %+v", items[0].Record)
	}
}

func TestPracticeDrillsEachItemOnce(t *testing.T) {
	srv := newSkillServer(t)
	var p Practice
	if code := get(t, srv, "/api/practice?skill=eodo", &p); code != http.StatusOK {
		t.Fatalf("status = %d", code)
	}
	seen := map[string]string{}
	for _, st := range p.Steps {
		for _, it := range st.Items {
			key := fmt.Sprint(it.ItemType, it.ItemID)
			if first, dup := seen[key]; dup {
				t.Errorf("%q drilled under both %s and %s", it.Prompt, first, st.Skill)
			}
			seen[key] = st.Skill
		}
	}
	if last := p.Steps[len(p.Steps)-1]; last.Skill != "eodo" || len(last.Items) == 0 {
		t.Errorf("the target should end the session with its own items: %+v", last)
	}
}

// A skill only passages test has nothing to drill, and its prerequisites are
// not a stand-in for it.
func TestPracticeWithNothingToDrill(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	l := seed.Lesson{
		SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I",
		Exercises: []seed.Exercise{{Kind: seed.KindFillBlank, Skills: []string{"base"}, Prompt: "___", Answer: []string{"가"}}},
		Passages:  []seed.Passage{{Korean: "글", Questions: []seed.PassageQuestion{{Q: "?", Reference: "네", Skills: []string{"read"}}}}},
	}
	g, err := skills.Resolve([]seed.Lesson{l}, []skills.Skill{
		{ID: "base", Kind: skills.KindGrammar, Title: "Base", Book: "B", Lesson: 1},
		{ID: "read", Kind: skills.KindGrammar, Title: "Read", Book: "B", Lesson: 1, Requires: []string{"base"}},
	})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	if err := db.LoadSkills(ctx, g); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(New(db, nil, nil).Routes())
	defer srv.Close()

	var p Practice
	get(t, srv, "/api/practice?skill=read", &p)
	if len(p.Steps) != 0 {
		t.Errorf("steps = %+v, want none", p.Steps)
	}
}

func TestPracticeWithoutAudioSkipsListening(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	l := seed.Lesson{SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I"}
	for i := range 6 {
		l.Exercises = append(l.Exercises, seed.Exercise{Kind: seed.KindFillBlank, Skills: []string{"s"},
			Prompt: fmt.Sprint("Listen ", i), Answer: []string{"가"}, Payload: json.RawMessage(`{"speak":"가"}`)})
	}
	l.Exercises = append(l.Exercises, seed.Exercise{Kind: seed.KindFillBlank, Skills: []string{"s"}, Prompt: "Read", Answer: []string{"가"}})
	g, err := skills.Resolve([]seed.Lesson{l}, []skills.Skill{{ID: "s", Kind: skills.KindGrammar, Title: "S", Book: "B", Lesson: 1}})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	if err := db.LoadSkills(ctx, g); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(New(db, nil, nil).Routes())
	defer srv.Close()

	var p Practice
	get(t, srv, "/api/practice?skill=s&audio=0", &p)
	if len(p.Steps) != 1 || len(p.Steps[0].Items) != 1 || p.Steps[0].Items[0].Prompt != "Read" {
		t.Errorf("without audio: %+v, want only the item that needs none", p.Steps)
	}
	get(t, srv, "/api/practice?skill=s", &p)
	if len(p.Steps) != 1 || len(p.Steps[0].Items) != itemsForFocus {
		t.Errorf("with audio: %+v", p.Steps)
	}
}

// Rewording a prompt retires the old one. What was answered under it is still
// evidence about the skill, while the item itself is no longer drilled.
func TestRewordedItemsKeepTheirEvidence(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	load := func(prompt string) {
		t.Helper()
		l := seed.Lesson{
			SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I",
			Vocab:     []seed.Vocab{{Korean: "가다", English: []string{"go"}, POS: "verb"}},
			Exercises: []seed.Exercise{{Kind: seed.KindFillBlank, Skills: []string{"eo-a"}, Prompt: prompt, Answer: []string{"가요"}}},
		}
		g, err := skills.Resolve([]seed.Lesson{l}, []skills.Skill{{ID: "eo-a", Kind: skills.KindForm, Title: "어/아", Book: "B", Lesson: 1}})
		if err != nil {
			t.Fatal(err)
		}
		if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
			t.Fatal(err)
		}
		if err := db.LoadSkills(ctx, g); err != nil {
			t.Fatal(err)
		}
	}
	load("가다 → ___")
	if _, err := db.Exec(`
		INSERT INTO sessions (chapter_id, mode) SELECT id, 'grammar' FROM chapters;
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, user_answer, elapsed_ms)
		SELECT s.id, 'exercise', e.id, 'typed', 0, 0, 'x', 1 FROM sessions s, exercises e`); err != nil {
		t.Fatal(err)
	}
	load("가다 → ___ (polite)")
	load("가다 → ___ (polite)")

	first, err := db.FirstTries(ctx)
	if err != nil || len(first) != 1 {
		t.Errorf("%d answers still count toward the skill (%v), want 1", len(first), err)
	}
	rows, err := db.Skills(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if rows[0].Items != 1 {
		t.Errorf("skill has %d items, want only the reworded one", rows[0].Items)
	}
	items, err := db.SkillItems(ctx, "eo-a")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 || items[0].Text != "가다 → ___ (polite)" {
		t.Errorf("items = %+v, want only the reworded one", items)
	}
}

// The skill map and an item's record read the same first tries the score does:
// one per step, however often the step was repeated.
func TestSkillsCountBothStepsOfAWord(t *testing.T) {
	srv := newSkillServer(t)
	var created struct {
		ID int64 `json:"id"`
	}
	post(t, srv, "/api/sessions", `{"chapterId":1,"mode":"vocab_learn"}`, &created)
	answer := func(stage string, correct bool) {
		t.Helper()
		body := fmt.Sprintf(`{"sessionId":%d,"itemType":"vocab","itemId":1,"stage":%q,"correct":%t,"originalCorrect":%t,"userAnswer":"","rubric":null,"elapsedMs":0}`,
			created.ID, stage, correct, correct)
		if code := post(t, srv, "/api/attempts", body, nil); code != http.StatusCreated {
			t.Fatalf("attempt status = %d", code)
		}
	}
	answer("mc", true)
	answer("typed", false)
	answer("mc", true)
	answer("typed", true)

	var m SkillMap
	get(t, srv, "/api/skills", &m)
	for _, s := range m.Skills {
		if s.Slug == "go" && (s.Mastery.Attempts != 2 || s.Mastery.Status != skills.StatusWeak) {
			t.Errorf("mastery = %+v, want two answers and weak", s.Mastery)
		}
	}
	var items []store.SkillItem
	get(t, srv, "/api/skills/go/items", &items)
	if len(items) != 1 {
		t.Fatalf("items = %+v", items)
	}
	if r := items[0].Record; r.Attempts != 2 || r.Correct != 1 || r.LastCorrect == nil || *r.LastCorrect || r.LastAt == nil {
		t.Errorf("record = %+v, want 1 of 2 and last missed", r)
	}
}

// A practice session is found again by the skill it was for, and rebuilt from
// what drills each of its steps.
func TestPracticeSessionsAreKeptBySkill(t *testing.T) {
	srv := newSkillServer(t)
	start := func(skill string) int64 {
		t.Helper()
		var created struct {
			ID int64 `json:"id"`
		}
		if code := post(t, srv, "/api/sessions", `{"mode":"skill_practice","skill":"`+skill+`"}`, &created); code != http.StatusCreated {
			t.Fatalf("create status = %d, want 201", code)
		}
		body := fmt.Sprintf(`{"sessionId":%d,"itemType":"exercise","itemId":1,"stage":"typed","correct":true,"originalCorrect":true,"userAnswer":"","elapsedMs":0,"key":"k","snapshot":{"skill":%q}}`,
			created.ID, skill)
		if code := post(t, srv, "/api/attempts", body, nil); code != http.StatusCreated {
			t.Fatalf("attempt status = %d, want 201", code)
		}
		return created.ID
	}
	weakest, focused := start(""), start("eodo")
	for query, want := range map[string]int64{"": weakest, "skill=eodo": focused, "skill=go": 0} {
		if got := openSessions(t, srv, query)[store.ModeSkillPractice].SessionID; got != want {
			t.Errorf("?%s offers session %d, want %d", query, got, want)
		}
	}
	if code := post(t, srv, "/api/sessions", `{"chapterId":1,"mode":"grammar","skill":"eodo"}`, nil); code != http.StatusBadRequest {
		t.Errorf("a lesson module for a skill = %d, want 400", code)
	}

	var items []store.PracticeItem
	if code := get(t, srv, "/api/skills/eo-a/practice", &items); code != http.StatusOK || len(items) != 2 {
		t.Errorf("status %d with %d items, want both exercises on the form", code, len(items))
	}
	for _, i := range items {
		if want := map[bool]string{true: "You may eat."}[i.Prompt == "먹___ 돼요"]; i.English != want {
			t.Errorf("%s means %q, want %q", i.Prompt, i.English, want)
		}
	}
	if code := get(t, srv, "/api/skills/nope/practice", nil); code != http.StatusNotFound {
		t.Errorf("unknown skill = %d, want 404", code)
	}
}

// Saying a pattern's sentence is evidence about the pattern, though only as
// much as turning a flashcard is, and it does not become a drill for it.
func TestSpokenPatternFeedsItsSkill(t *testing.T) {
	srv := newSkillServer(t)
	var points []store.GrammarPointItem
	get(t, srv, "/api/chapters/1/grammar", &points)
	for range 20 {
		var session struct{ ID int64 }
		post(t, srv, "/api/sessions", `{"chapterId":1,"mode":"speak"}`, &session)
		body := fmt.Sprintf(`{"sessionId":%d,"itemType":"grammar_point","itemId":%d,"stage":"spoken","correct":true,"originalCorrect":true,"userAnswer":"","rubric":null,"elapsedMs":1}`,
			session.ID, points[0].ID)
		if code := post(t, srv, "/api/attempts", body, nil); code != http.StatusCreated {
			t.Fatalf("status = %d", code)
		}
	}
	var m SkillMap
	get(t, srv, "/api/skills", &m)
	eodo := m.Skills[2]
	if eodo.Mastery.Attempts != 20 || eodo.Mastery.Status != skills.StatusShaky {
		t.Errorf("eodo after saying it well 20 times: %+v, want 20 attempts and shaky", eodo.Mastery)
	}
	if eodo.Items != 1 {
		t.Errorf("eodo has %d items to practice, want its one exercise", eodo.Items)
	}
}

// Foundations share what the target leaves, the weakest first: a chain of
// shaky ones must not use the session up before a weak direct prerequisite.
func TestPracticeGivesRoomToTheWeakestFoundation(t *testing.T) {
	est := map[string]skills.Estimate{
		"shaky-low":  {Status: skills.StatusShaky, Mastery: 0.6},
		"shaky-high": {Status: skills.StatusShaky, Mastery: 0.75},
		"weak":       {Status: skills.StatusWeak, Mastery: 0.4},
		"weaker":     {Status: skills.StatusWeak, Mastery: 0.1},
	}
	got := []string{"shaky-high", "weak", "new", "shaky-low", "weaker"}
	slices.SortStableFunc(got, func(a, b string) int { return compareNeed(est, a, b) })
	if want := []string{"weaker", "weak", "new", "shaky-low", "shaky-high"}; !slices.Equal(got, want) {
		t.Errorf("order = %v, want %v", got, want)
	}
}

// A skill whose exercises were all retired keeps its figure, but sending
// someone to practise it would open an empty session.
func TestDiagnosisOnlyNamesWhatCanBePractised(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	list := []skills.Skill{
		{ID: "base", Kind: skills.KindForm, Title: "base", Book: "B", Lesson: 1},
		{ID: "top", Kind: skills.KindForm, Title: "top", Book: "B", Lesson: 1, Requires: []string{"base"}},
	}
	load := func(ex ...seed.Exercise) {
		t.Helper()
		l := seed.Lesson{
			SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I",
			Vocab:     []seed.Vocab{{Korean: "가다", English: []string{"go"}, POS: "verb"}},
			Exercises: ex,
		}
		g, err := skills.Resolve([]seed.Lesson{l}, list)
		if err != nil {
			t.Fatal(err)
		}
		if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
			t.Fatal(err)
		}
		if err := db.LoadSkills(ctx, g); err != nil {
			t.Fatal(err)
		}
	}
	base := seed.Exercise{Kind: seed.KindFillBlank, Skills: []string{"base"}, Prompt: "a ___", Answer: []string{"x"}}
	top := seed.Exercise{Kind: seed.KindFillBlank, Skills: []string{"top"}, Prompt: "b ___", Answer: []string{"y"}}
	load(base, top)
	for range 4 {
		if _, err := db.Exec(`
			INSERT INTO sessions (chapter_id, mode) SELECT id, 'grammar' FROM chapters;
			INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, user_answer, elapsed_ms)
			SELECT (SELECT MAX(id) FROM sessions), 'exercise', e.id, 'typed', 0, 0, 'x', 1 FROM exercises e`); err != nil {
			t.Fatal(err)
		}
	}
	found := func() []string {
		t.Helper()
		m, err := New(db, nil, nil).skillMap(ctx, time.Now())
		if err != nil {
			t.Fatal(err)
		}
		out := []string{}
		for _, f := range m.Diagnosis {
			out = append(out, f.Skill.Skill)
		}
		return out
	}
	if got := found(); !slices.Equal(got, []string{"base"}) {
		t.Errorf("findings = %v, want the root alone", got)
	}
	load(top)
	if got := found(); !slices.Equal(got, []string{"top"}) {
		t.Errorf("findings with nothing to drill for base = %v, want top", got)
	}
}

// One miss among many right answers rates no pattern weak, and is still what to
// go back to: Progress names it, practice opens on it, and a session without a
// miss puts it right.
func TestAMissIsWorthFixingUntilItIsPutRight(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	l := seed.Lesson{SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I"}
	var list []skills.Skill
	for _, id := range []string{"a", "b", "c"} {
		list = append(list, skills.Skill{ID: id, Kind: skills.KindGrammar, Title: id, Book: "B", Lesson: 1})
		for i := range 6 {
			l.Exercises = append(l.Exercises, seed.Exercise{Kind: seed.KindFillBlank, Skills: []string{id},
				Prompt: fmt.Sprint(id, i, " ___"), Answer: []string{"가"}})
		}
	}
	g, err := skills.Resolve([]seed.Lesson{l}, list)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if err := db.LoadLessons(ctx, []seed.Lesson{l}); err != nil {
		t.Fatal(err)
	}
	if err := db.LoadSkills(ctx, g); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(New(db, nil, nil).Routes())
	defer srv.Close()

	// Six exercises each, in the order they are numbered: a is 1 to 6.
	run := func(mode string, wrong ...int) {
		t.Helper()
		var s struct{ ID int64 }
		chapter := "1"
		if mode == store.ModeSkillPractice {
			chapter = "null"
		}
		post(t, srv, "/api/sessions", fmt.Sprintf(`{"chapterId":%s,"mode":%q}`, chapter, mode), &s)
		for id := 1; id <= 18; id++ {
			ok := !slices.Contains(wrong, id)
			post(t, srv, "/api/attempts", fmt.Sprintf(`{"sessionId":%d,"itemType":"exercise","itemId":%d,"stage":"typed","correct":%t,"originalCorrect":%t,"userAnswer":"x","elapsedMs":0}`, s.ID, id, ok, ok), nil)
			if !ok {
				// Got right when it came back in the same run: still a miss.
				post(t, srv, "/api/attempts", fmt.Sprintf(`{"sessionId":%d,"itemType":"exercise","itemId":%d,"stage":"typed","correct":true,"originalCorrect":true,"userAnswer":"x","elapsedMs":0}`, s.ID, id), nil)
			}
		}
	}
	// What Progress lists, and what practice is made of: the two agree.
	toFix := func() []string {
		t.Helper()
		var m SkillMap
		get(t, srv, "/api/skills", &m)
		listed := []string{}
		for _, f := range m.Diagnosis {
			listed = append(listed, f.Skill.Skill)
		}
		var p Practice
		get(t, srv, "/api/practice", &p)
		drilled := []string{}
		for _, st := range p.Steps {
			drilled = append(drilled, st.Skill)
		}
		if !slices.Equal(listed, drilled) {
			t.Errorf("Progress lists %v and practice drills %v", listed, drilled)
		}
		return listed
	}
	run(store.ModeGrammar, 3, 13, 14)
	if got := toFix(); !slices.Equal(got, []string{"c", "a"}) {
		t.Errorf("after missing one of a and two of c: %v, want c and then a", got)
	}
	var p Practice
	get(t, srv, "/api/practice", &p)
	if first := p.Steps[1].Items[0]; first.ItemID != 3 || p.Steps[1].Reason != skills.ReasonMissed {
		t.Errorf("a is practiced for %q from exercise %d, want the one missed first", p.Steps[1].Reason, first.ItemID)
	}
	run(store.ModeSkillPractice)
	if got := toFix(); len(got) != 0 {
		t.Errorf("after a session with no miss: %v, want nothing", got)
	}
}

// A database last used before there were skills: its answers count too, also
// those to questions that have been reworded since.
func TestAnswersFromBeforeSkillsCount(t *testing.T) {
	db, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	ctx := context.Background()
	lesson := func(v string) seed.Lesson {
		return seed.Lesson{
			SchemaVersion: seed.SchemaVersion, Book: "B", LessonNo: 1, Position: 1, Title: "T", Intro: "I",
			Vocab:         []seed.Vocab{{Korean: "가다", English: []string{"go"}, POS: "verb"}},
			GrammarPoints: []seed.GrammarPoint{{ID: "gp", Title: "GP"}},
			Exercises:     []seed.Exercise{{Kind: seed.KindFillBlank, GrammarPoint: "gp", Prompt: "___" + v, Answer: []string{"가요"}}},
			Passages: []seed.Passage{{Korean: "지문" + v, Questions: []seed.PassageQuestion{
				{Q: "뭐예요?", Reference: "네.", GrammarPoints: []string{"gp"}},
			}}},
		}
	}
	if err := db.LoadLessons(ctx, []seed.Lesson{lesson("")}); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`
		INSERT INTO sessions (chapter_id, mode) SELECT id, 'grammar' FROM chapters;
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, user_answer, elapsed_ms)
		SELECT s.id, 'exercise', e.id, 'typed', 0, 0, 'x', 1 FROM sessions s, exercises e;
		INSERT INTO attempts (session_id, item_type, item_id, stage, correct, original_correct, user_answer, elapsed_ms)
		SELECT s.id, 'passage_question', q.id, 'typed', 1, 1, 'x', 1 FROM sessions s, passage_questions q`); err != nil {
		t.Fatal(err)
	}
	now := lesson(" (new)")
	g, err := skills.Resolve([]seed.Lesson{now}, []skills.Skill{{ID: "gp", Kind: skills.KindGrammar, Title: "GP", Book: "B", Lesson: 1}})
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		if err := db.LoadLessons(ctx, []seed.Lesson{now}); err != nil {
			t.Fatal(err)
		}
		if err := db.LoadSkills(ctx, g); err != nil {
			t.Fatal(err)
		}
		if first, err := db.FirstTries(ctx); err != nil || len(first) != 2 {
			t.Errorf("%d answers count toward the skill (%v), want 2", len(first), err)
		}
	}
}
