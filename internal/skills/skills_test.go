package skills

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/seed"
)

const book = "Test Book"

func lessons() []seed.Lesson {
	return []seed.Lesson{
		{
			SchemaVersion: seed.SchemaVersion, Book: book, LessonNo: 1, Position: 1, Title: "one", Intro: "x",
			Vocab:         []seed.Vocab{{Korean: "가다", English: []string{"go"}, POS: "verb"}, {Korean: "오다", English: []string{"come"}, POS: "verb"}},
			GrammarPoints: []seed.GrammarPoint{{ID: "eo-a", Title: "어/아", Example: seed.Example{Korean: "가요", English: "goes"}}},
			Exercises: []seed.Exercise{
				{Kind: seed.KindFillBlank, GrammarPoint: "eo-a", Prompt: "가다 → ___", Answer: []string{"가요"}},
			},
		},
		{
			SchemaVersion: seed.SchemaVersion, Book: book, LessonNo: 2, Position: 2, Title: "two", Intro: "x",
			GrammarPoints: []seed.GrammarPoint{{ID: "eodo", Title: "어도 되다", Example: seed.Example{Korean: "가도 돼요", English: "may go"}}},
			Exercises: []seed.Exercise{
				{Kind: seed.KindFillBlank, GrammarPoint: "eodo", Skills: []string{"eodo", "eo-a"}, Prompt: "가도 ___", Answer: []string{"돼요"}},
				{Kind: seed.KindFillBlank, Skills: []string{"past2", "eo-a"}, Prompt: "갔___", Answer: []string{"었어요"}},
			},
		},
	}
}

func baseSkills() []Skill {
	return []Skill{
		{ID: "eo-a", Kind: KindForm, Title: "어/아 form", Book: book, Lesson: 1},
		{ID: "verbs1", Kind: KindVocab, Title: "verbs", Book: book, Lesson: 1, Words: []string{"가다", "오다"}},
		{ID: "eodo", Kind: KindGrammar, Title: "~어도 되다", Book: book, Lesson: 2, Requires: []string{"eo-a"}},
		{ID: "past2", Kind: KindGrammar, Title: "~었었", Book: book, Lesson: 2, Requires: []string{"eo-a"}},
	}
}

func TestResolveTags(t *testing.T) {
	g, err := Resolve(lessons(), baseSkills())
	if err != nil {
		t.Fatal(err)
	}
	got := map[string][]string{}
	for _, tag := range g.Tags {
		got[tag.ItemType+":"+tag.Korean+tag.Prompt] = tag.Skills
	}
	want := map[string]string{
		"vocab:가다":          "verbs1",
		"exercise:가다 → ___": "eo-a",
		"exercise:가도 ___":   "eodo,eo-a",
		"exercise:갔___":     "past2,eo-a",
	}
	for k, w := range want {
		if strings.Join(got[k], ",") != w {
			t.Errorf("%s: got %v, want %s", k, got[k], w)
		}
	}
}

func TestResolveRejects(t *testing.T) {
	cases := map[string]func([]Skill) []Skill{
		"unknown skill": func(s []Skill) []Skill { s[2].Requires = []string{"nope"}; return s },
		"taught later":  func(s []Skill) []Skill { s[0].Requires = []string{"eodo"}; return s },
		"cycle": func(s []Skill) []Skill {
			s[2].Requires = []string{"past2"}
			s[3].Requires = []string{"eodo"}
			return s
		},
		"not vocabulary": func(s []Skill) []Skill { s[1].Words = []string{"먹다"}; return s },
		"duplicate id":   func(s []Skill) []Skill { return append(s, s[0]) },
		"unknown kind":   func(s []Skill) []Skill { s[0].Kind = "vibes"; return s },
		"not loaded":     func(s []Skill) []Skill { s[0].Lesson = 9; return s },
	}
	for want, mutate := range cases {
		_, err := Resolve(lessons(), mutate(baseSkills()))
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s: got %v", want, err)
		}
	}
}

func TestResolveRejectsTagFromLaterLesson(t *testing.T) {
	ls := lessons()
	ls[0].Exercises[0].Skills = []string{"eodo"}
	if _, err := Resolve(ls, baseSkills()); err == nil || !strings.Contains(err.Error(), "later lesson") {
		t.Fatalf("got %v", err)
	}
}

var now = time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)

func attempts(ref ItemRef, correct ...bool) []Attempt {
	var out []Attempt
	for _, c := range correct {
		out = append(out, Attempt{ItemType: ref.Type, ItemID: ref.ID, Stage: "typed", Correct: c, At: now})
	}
	return out
}

var (
	itemForm = ItemRef{ItemExercise, 1} // eo-a alone
	itemEodo = ItemRef{ItemExercise, 2} // eodo + eo-a
	itemPast = ItemRef{ItemExercise, 3} // past2 + eo-a
)

var testTags = map[ItemRef][]string{
	itemForm: {"eo-a"},
	itemEodo: {"eodo", "eo-a"},
	itemPast: {"past2", "eo-a"},
}

func TestMasteryShiftsBlameToTheWeakerSkill(t *testing.T) {
	// The form is solid on its own, so misses on 어도 되다 should land on it.
	var as []Attempt
	as = append(as, attempts(itemForm, true, true, true, true, true, true)...)
	as = append(as, attempts(itemEodo, false, false, false)...)
	est := Mastery(as, testTags, now)
	if est["eodo"].Status != StatusWeak {
		t.Errorf("eodo: %+v", est["eodo"])
	}
	if est["eo-a"].Status != StatusSolid {
		t.Errorf("eo-a should stay solid: %+v", est["eo-a"])
	}
}

func TestMasteryUntestedAndDecay(t *testing.T) {
	old := []Attempt{{ItemType: ItemExercise, ItemID: 1, Stage: "typed", Correct: false, At: now.Add(-10 * HalfLife)}}
	est := Mastery(old, testTags, now)
	if est["eo-a"].Status != StatusUntested {
		t.Errorf("a miss ten half-lives ago should be near-zero evidence: %+v", est["eo-a"])
	}
	if est["eo-a"].Attempts != 1 {
		t.Errorf("attempt count should not decay: %+v", est["eo-a"])
	}
}

func TestDiagnosePointsUpstream(t *testing.T) {
	g, err := Resolve(lessons(), baseSkills())
	if err != nil {
		t.Fatal(err)
	}
	// Everything built on the 어/아 form fails, and so does the form itself.
	var as []Attempt
	as = append(as, attempts(itemForm, false, false, true)...)
	as = append(as, attempts(itemEodo, false, false, false)...)
	as = append(as, attempts(itemPast, false, false, false)...)
	fs := Diagnose(g, Mastery(as, testTags, now))
	if len(fs) == 0 || fs[0].Skill.Skill != "eo-a" || fs[0].Kind != FindingRoot {
		t.Fatalf("want eo-a as the first root, got %+v", fs)
	}
	if strings.Join(fs[0].Explains, ",") != "eodo,past2" {
		t.Errorf("eo-a should explain both patterns, got %v", fs[0].Explains)
	}
	for _, f := range fs[1:] {
		if f.Skill.Skill == "eodo" || f.Skill.Skill == "past2" {
			t.Errorf("downstream skill %s listed as its own finding", f.Skill.Skill)
		}
	}
}

func TestDiagnoseLocalWeaknessAndProbe(t *testing.T) {
	g, err := Resolve(lessons(), baseSkills())
	if err != nil {
		t.Fatal(err)
	}
	// Only 어도 되다 has been practised, and only on items that also need the
	// form — so the form is barely evidenced. With the form solid elsewhere,
	// the weakness is local; with it untested, it is worth a probe.
	tags := map[ItemRef][]string{itemEodo: {"eodo"}}
	fs := Diagnose(g, Mastery(attempts(itemEodo, false, false, false), tags, now))
	var kinds []string
	for _, f := range fs {
		kinds = append(kinds, f.Kind+":"+f.Skill.Skill)
	}
	if strings.Join(kinds, " ") != "root:eodo probe:eo-a" {
		t.Errorf("got %v", kinds)
	}
}

func TestDiagnoseProbesOnlyDirectPrerequisites(t *testing.T) {
	// A chain root → mid → eo-a → eodo with only eodo tried and failing: eo-a,
	// the direct prerequisite, is a probe; its untested ancestors are not.
	list := append(baseSkills(),
		Skill{ID: "root", Kind: KindScript, Title: "root"},
		Skill{ID: "mid", Kind: KindScript, Title: "mid", Requires: []string{"root"}},
	)
	list[0].Requires = []string{"mid"}
	g, err := Resolve(lessons(), list)
	if err != nil {
		t.Fatal(err)
	}
	tags := map[ItemRef][]string{itemEodo: {"eodo"}}
	fs := Diagnose(g, Mastery(attempts(itemEodo, false, false, false), tags, now))
	var kinds []string
	for _, f := range fs {
		kinds = append(kinds, f.Kind+":"+f.Skill.Skill)
	}
	if strings.Join(kinds, " ") != "root:eodo probe:eo-a" {
		t.Errorf("got %v", kinds)
	}
}

func TestPlanForPutsWeakPrerequisitesFirst(t *testing.T) {
	g, err := Resolve(lessons(), baseSkills())
	if err != nil {
		t.Fatal(err)
	}
	est := Mastery(attempts(itemForm, false, false), testTags, now)
	steps := PlanFor(g, est, "eodo")
	if len(steps) != 2 || steps[0].Skill != "eo-a" || steps[0].Reason != ReasonFoundation || steps[1].Skill != "eodo" {
		t.Fatalf("got %+v", steps)
	}
	// A solid prerequisite is skipped.
	est = Mastery(attempts(itemForm, true, true, true, true, true), testTags, now)
	if steps := PlanFor(g, est, "eodo"); len(steps) != 1 {
		t.Fatalf("solid foundation should be skipped, got %+v", steps)
	}
}

func TestPlanForChecksOnlyDirectUntestedPrerequisites(t *testing.T) {
	// A chain root → mid → eo-a → eodo with nothing tried: only eo-a, the
	// direct prerequisite, is checked. A long untested chain must not fill
	// the session before the target is reached.
	list := append(baseSkills(),
		Skill{ID: "root", Kind: KindScript, Title: "root"},
		Skill{ID: "mid", Kind: KindScript, Title: "mid", Requires: []string{"root"}},
	)
	list[0].Requires = []string{"mid"}
	g, err := Resolve(lessons(), list)
	if err != nil {
		t.Fatal(err)
	}
	steps := PlanFor(g, map[string]Estimate{}, "eodo")
	if len(steps) != 2 || steps[0].Skill != "eo-a" || steps[0].Reason != ReasonProbe || steps[1].Skill != "eodo" {
		t.Fatalf("got %+v", steps)
	}
}

func TestAutoPlanOrdersRootBeforeFollowUps(t *testing.T) {
	g, err := Resolve(lessons(), baseSkills())
	if err != nil {
		t.Fatal(err)
	}
	var as []Attempt
	as = append(as, attempts(itemForm, false, false, true)...)
	as = append(as, attempts(itemEodo, false, false, false)...)
	as = append(as, attempts(itemPast, false, false, false)...)
	est := Mastery(as, testTags, now)
	steps := AutoPlan(g, Diagnose(g, est), 3)
	var got []string
	for _, s := range steps {
		got = append(got, s.Skill+":"+s.Reason)
	}
	if strings.Join(got, " ") != "eo-a:weak spot eodo:follow-up past2:follow-up" {
		t.Errorf("got %v", got)
	}
}

// Evidence decays from the moment it is recorded, and whole-number evidence
// lands exactly on the thresholds, so the labels have to hold a minute later.
func TestStatusJustAfterAnswering(t *testing.T) {
	ref := ItemRef{"exercise", 1}
	tags := map[ItemRef][]string{ref: {"s"}}
	for _, tc := range []struct {
		name    string
		answers []bool
		want    string
	}{
		{"one right", []bool{true}, StatusShaky},
		{"one wrong", []bool{false}, StatusWeak},
		{"three right", []bool{true, true, true}, StatusSolid},
		{"two of three", []bool{true, true, false}, StatusShaky},
	} {
		now := time.Date(2026, 12, 22, 12, 0, 0, 0, time.UTC)
		var attempts []Attempt
		for _, ok := range tc.answers {
			attempts = append(attempts, Attempt{ItemType: ref.Type, ItemID: ref.ID, Stage: "typed", Correct: ok, At: now})
		}
		for _, later := range []time.Duration{0, time.Minute, 6 * time.Hour} {
			if got := Mastery(attempts, tags, now.Add(later))["s"]; got.Status != tc.want {
				t.Errorf("%s, %s later: %s at %.4f (evidence %.4f), want %s", tc.name, later, got.Status, got.Mastery, got.Evidence, tc.want)
			}
		}
	}
}

// One right answer reads "shaky" only because it is one answer. It must not be
// named as the reason something built on it keeps failing.
func TestDiagnoseDoesNotBlameASkillWithNoMisses(t *testing.T) {
	g := FromStored([]Skill{
		{ID: "base", Kind: KindGrammar, Title: "Base"},
		{ID: "top", Kind: KindGrammar, Title: "Top", Requires: []string{"base"}},
	}, map[string]int{})
	now := time.Now()
	base, top := ItemRef{"exercise", 1}, ItemRef{"exercise", 2}
	tags := map[ItemRef][]string{base: {"base"}, top: {"top"}}
	at := func(r ItemRef, ok bool) Attempt {
		return Attempt{ItemType: r.Type, ItemID: r.ID, Stage: "typed", Correct: ok, At: now.Add(-time.Hour)}
	}
	misses := []Attempt{at(top, false), at(top, false), at(top, false)}
	f := Diagnose(g, Mastery(append(misses, at(base, true)), tags, now))
	if len(f) != 1 || f[0].Skill.Skill != "top" {
		t.Errorf("findings = %+v, want only top", f)
	}
	f = Diagnose(g, Mastery(append(misses, at(base, true), at(base, false)), tags, now))
	if len(f) == 0 || f[0].Skill.Skill != "base" {
		t.Errorf("findings = %+v, want base once it has a miss", f)
	}
}

// repeat is n right or wrong answers on one item at one stage.
func repeat(stage string, correct bool, n int) []Attempt {
	var out []Attempt
	for range n {
		out = append(out, Attempt{ItemType: itemForm.Type, ItemID: itemForm.ID, Stage: stage, Correct: correct, At: now})
	}
	return out
}

func TestSolidNeedsTypedAnswers(t *testing.T) {
	for _, tc := range []struct {
		name     string
		attempts []Attempt
		want     string
	}{
		{"flips alone", repeat("flip", true, 500), StatusShaky},
		{"multiple choice alone", repeat("mc", true, 500), StatusShaky},
		{"tiles alone", repeat("tiles", true, 500), StatusShaky},
		{"both", append(repeat("flip", true, 500), repeat("mc", true, 500)...), StatusShaky},
		{"said out loud", repeat("spoken", true, 500), StatusShaky},
		{"with one typed", append(repeat("mc", true, 500), repeat("typed", true, 1)...), StatusShaky},
		{"with three typed", append(repeat("mc", true, 500), repeat("typed", true, 3)...), StatusSolid},
		{"a third misspelled", append(append(repeat("flip", true, 500), repeat("typed", true, 8)...), repeat("typed", false, 4)...), StatusShaky},
		{"typed alone", repeat("typed", true, 3), StatusSolid},
	} {
		e := Mastery(tc.attempts, testTags, now)["eo-a"]
		if e.Status != tc.want {
			t.Errorf("%s: %s at %.4f, want %s", tc.name, e.Status, e.Mastery, tc.want)
		}
		// What the screen says and what it shows must agree.
		if (e.Status == StatusSolid) != (percent(e.Mastery) >= SolidAt) {
			t.Errorf("%s: %s · %.0f%%", tc.name, e.Status, e.Mastery*100)
		}
	}
}

// A skill held under solid for want of typing has nothing wrong with it, and
// must not be blamed for what is built on it.
func TestRecognitionAloneIsNotASuspect(t *testing.T) {
	g, err := Resolve(lessons(), baseSkills())
	if err != nil {
		t.Fatal(err)
	}
	tags := map[ItemRef][]string{itemForm: {"eo-a"}, itemEodo: {"eodo"}}
	as := append(repeat("mc", true, 20), attempts(itemEodo, false, false, false)...)
	fs := Diagnose(g, Mastery(as, tags, now))
	if len(fs) != 1 || fs[0].Skill.Skill != "eodo" {
		t.Errorf("findings = %+v, want only eodo", fs)
	}
}

// Picking a word, building it and typing it are all evidence. Only typing has
// full weight.
func TestEveryStepOfAWordIsEvidence(t *testing.T) {
	as := append(repeat("mc", true, 1), repeat("tiles", true, 1)...)
	e := Mastery(append(as, repeat("typed", false, 1)...), testTags, now)["eo-a"]
	if e.Attempts != 3 || e.Evidence != 2 || e.Mastery != 0.5 || e.Status != StatusWeak {
		t.Errorf("got %+v, want 1 right out of 2", e)
	}
}

// The plain counts are what the screens read out, so a miss shared between
// skills is a whole miss for each of them.
func TestMissesArePlainCounts(t *testing.T) {
	tags := map[ItemRef][]string{{ItemExercise, 1}: {"a", "b"}, {ItemExercise, 2}: {"b"}}
	est := Mastery([]Attempt{
		{ItemType: ItemExercise, ItemID: 1, Stage: "typed", Correct: false, At: now},
		{ItemType: ItemExercise, ItemID: 1, Stage: "typed", Correct: true, At: now},
		{ItemType: ItemExercise, ItemID: 2, Stage: "typed", Correct: false, At: now},
	}, tags, now)
	if a := est["a"]; a.Misses != 1 || a.Attempts != 2 {
		t.Errorf("a missed %d of %d, want 1 of 2", a.Misses, a.Attempts)
	}
	if b := est["b"]; b.Misses != 2 || b.Attempts != 3 {
		t.Errorf("b missed %d of %d, want 2 of 3", b.Misses, b.Attempts)
	}
}

// A chain vowels → finals → linking with the finals solid: a slip with the
// vowels cannot be why linking fails, so linking is the thing to fix.
func TestSolidSkillEndsTheSearchForACause(t *testing.T) {
	g := FromStored([]Skill{
		{ID: "vowels"}, {ID: "finals", Requires: []string{"vowels"}}, {ID: "linking", Requires: []string{"finals"}},
	}, nil)
	est := map[string]Estimate{
		"vowels":  {Skill: "vowels", Status: StatusShaky, Mastery: 0.7, Attempts: 9, Misses: 2},
		"finals":  {Skill: "finals", Status: StatusSolid, Mastery: 0.9, Attempts: 9},
		"linking": {Skill: "linking", Status: StatusWeak, Mastery: 0.3, Attempts: 6, Misses: 4},
	}
	fs := Diagnose(g, est)
	if len(fs) != 1 || fs[0].Skill.Skill != "linking" {
		t.Errorf("findings = %+v, want linking alone", fs)
	}
	if steps := PlanFor(g, est, "linking"); len(steps) != 1 {
		t.Errorf("plan = %+v, want linking alone", steps)
	}

	// With the finals shaky too, the trouble does go all the way down.
	est["finals"] = Estimate{Skill: "finals", Status: StatusShaky, Mastery: 0.7, Attempts: 9, Misses: 2}
	if fs := Diagnose(g, est); len(fs) != 1 || fs[0].Skill.Skill != "vowels" {
		t.Errorf("findings = %+v, want vowels alone", fs)
	}
}

// Skills with nothing to drill are never named, and do not use up the places
// for the prerequisites that could be checked.
func TestEmptySkillsAreNeverSuggested(t *testing.T) {
	g := FromStored([]Skill{
		{ID: "u1"}, {ID: "u2"}, {ID: "p3"},
		{ID: "top", Requires: []string{"u1", "u2", "p3"}},
	}, map[string]int{})
	g.Empty = map[string]bool{"u1": true, "u2": true}
	est := map[string]Estimate{
		"u1":  {Skill: "u1", Mastery: 0.1, Evidence: 5, Status: StatusWeak, Misses: 1},
		"top": {Skill: "top", Mastery: 0.2, Evidence: 5, Status: StatusWeak, Misses: 1},
	}
	var found []string
	for _, f := range Diagnose(g, est) {
		found = append(found, f.Kind+" "+f.Skill.Skill)
	}
	if !slices.Equal(found, []string{"root top", "probe p3"}) {
		t.Errorf("findings = %v", found)
	}
	var steps []string
	for _, s := range PlanFor(g, est, "top") {
		steps = append(steps, s.Skill)
	}
	if !slices.Equal(steps, []string{"p3", "top"}) {
		t.Errorf("plan = %v", steps)
	}
}

func TestUnmended(t *testing.T) {
	first, second := ItemRef{"exercise", 1}, ItemRef{"exercise", 2}
	tags := map[ItemRef][]string{first: {"a"}, second: {"a", "b"}}
	try := func(session int64, r ItemRef, ok bool, daysAgo int) Attempt {
		return Attempt{Session: session, ItemType: r.Type, ItemID: r.ID, Stage: "typed", Correct: ok, At: now.AddDate(0, 0, -daysAgo)}
	}
	spoken := try(2, first, false, 0)
	spoken.Stage = "spoken"
	for _, c := range []struct {
		name     string
		attempts []Attempt
		want     bool
	}{
		{"all right", []Attempt{try(1, first, true, 0), try(1, second, true, 0)}, false},
		{"one missed among others", []Attempt{try(1, first, false, 0), try(1, second, true, 0)}, true},
		{"put right in a later session, by another item", []Attempt{try(1, first, false, 1), try(2, second, true, 0)}, false},
		{"missed again", []Attempt{try(1, first, false, 2), try(2, first, true, 1), try(3, second, false, 0)}, true},
		{"long ago", []Attempt{try(1, first, false, 40)}, false},
		{"only how it sounded", []Attempt{try(1, first, true, 1), spoken}, false},
	} {
		est := Mastery(c.attempts, tags, now)
		if est["a"].Unmended != c.want {
			t.Errorf("%s: unmended = %t, want %t", c.name, est["a"].Unmended, c.want)
		}
		if est["b"].Unmended {
			t.Errorf("%s: b is blamed for a miss at what is there to test a", c.name)
		}
	}
}

// A miss not yet put right is named on its own, unless a finding covers it: a
// root is there already, and so is a weak skill under one. A set of words never
// is, since its words come back one by one.
func TestDiagnoseNamesMissesNotYetPutRight(t *testing.T) {
	g := FromStored([]Skill{
		{ID: "root", Kind: KindGrammar}, {ID: "under", Kind: KindGrammar, Requires: []string{"root"}},
		{ID: "slip", Kind: KindGrammar}, {ID: "words", Kind: KindVocab}, {ID: "fine", Kind: KindGrammar},
	}, nil)
	est := map[string]Estimate{
		"root":  {Skill: "root", Status: StatusWeak, Mastery: 0.3, Attempts: 6, Misses: 4, Unmended: true},
		"under": {Skill: "under", Status: StatusWeak, Mastery: 0.4, Attempts: 6, Misses: 3, Unmended: true},
		"slip":  {Skill: "slip", Status: StatusSolid, Mastery: 0.85, Attempts: 12, Misses: 1, Unmended: true},
		"words": {Skill: "words", Status: StatusSolid, Mastery: 0.9, Attempts: 20, Misses: 1, Unmended: true},
		"fine":  {Skill: "fine", Status: StatusSolid, Mastery: 0.9, Attempts: 9},
	}
	fs := Diagnose(g, est)
	var found, steps []string
	for _, f := range fs {
		found = append(found, f.Kind+" "+f.Skill.Skill)
	}
	if !slices.Equal(found, []string{"root root", "missed slip"}) {
		t.Errorf("findings = %v", found)
	}
	for _, s := range AutoPlan(g, fs, 3) {
		steps = append(steps, s.Reason+" "+s.Skill)
	}
	if !slices.Equal(steps, []string{"weak spot root", "missed slip", "follow-up under"}) {
		t.Errorf("plan = %v", steps)
	}
}

// Practice opens on what Progress puts first. A guess at what might be under it
// comes after, though the map teaches it before.
func TestAutoPlanOpensOnTheFirstFinding(t *testing.T) {
	g := FromStored([]Skill{{ID: "untried"}, {ID: "weak", Requires: []string{"untried"}}}, nil)
	fs := Diagnose(g, map[string]Estimate{"weak": {Skill: "weak", Status: StatusWeak, Mastery: 0.3, Attempts: 6, Misses: 4}})
	steps := AutoPlan(g, fs, 3)
	if len(steps) != 2 || steps[0].Skill != "weak" || steps[1].Reason != ReasonProbe {
		t.Errorf("plan = %+v, want weak and then a check of what it needs", steps)
	}
}

// A solid skill in between rules out what it is built on: whoever reads Hangul
// well does not miss 은/는 for want of vowels.
func TestSolidSkillEndsTheSearchUpstream(t *testing.T) {
	g := FromStored([]Skill{
		{ID: "vowels"}, {ID: "blocks", Requires: []string{"vowels"}},
		{ID: "read", Requires: []string{"vowels"}},
		{ID: "topic", Requires: []string{"read"}}, {ID: "also", Requires: []string{"topic"}},
	}, map[string]int{})
	at := func(m float64, status string) Estimate {
		return Estimate{Mastery: m, Evidence: 5, Status: status, Misses: 1}
	}
	est := map[string]Estimate{
		"vowels": at(0.78, StatusShaky), "blocks": at(0.5, StatusWeak), "read": at(0.87, StatusSolid),
		"topic": at(0.5, StatusWeak), "also": at(0.4, StatusWeak),
	}
	for id, e := range est {
		e.Skill = id
		est[id] = e
	}
	explains := map[string][]string{}
	for _, f := range Diagnose(g, est) {
		explains[f.Skill.Skill] = f.Explains
	}
	if !slices.Equal(explains["vowels"], []string{"blocks"}) || !slices.Equal(explains["topic"], []string{"also"}) || len(explains) != 2 {
		t.Errorf("findings = %v", explains)
	}
	if steps := PlanFor(g, est, "also"); len(steps) != 2 || steps[0].Skill != "topic" {
		t.Errorf("plan = %v", steps)
	}
	// With reading in doubt too, the vowels are back in question.
	est["read"] = Estimate{Skill: "read", Mastery: 0.7, Evidence: 5, Status: StatusShaky, Misses: 1}
	if f := Diagnose(g, est); f[0].Skill.Skill != "vowels" || len(f) != 1 {
		t.Errorf("findings = %v", f)
	}
}
