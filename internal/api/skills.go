package api

import (
	"cmp"
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"time"

	"github.com/dominicgodfrey/korLearn/internal/skills"
	"github.com/dominicgodfrey/korLearn/internal/store"
)

// SkillView is one skill with its current mastery.
type SkillView struct {
	store.SkillRow
	Mastery skills.Estimate `json:"mastery"`
}

// SkillMap is the whole graph as the skills page draws it.
type SkillMap struct {
	Skills    []SkillView      `json:"skills"`
	Diagnosis []skills.Finding `json:"diagnosis"`
}

// skillMap computes mastery and the diagnosis from scratch on every call.
// Like the rest of the stats, nothing is cached or stored: it is a pure
// function of the attempts table, and at single-user scale that is cheap.
func (s *Server) skillMap(ctx context.Context, now time.Time) (SkillMap, error) {
	m, _, _, err := s.skillState(ctx, now, true)
	return m, err
}

// skillState is skillMap plus the graph and estimates it was built from, for
// the endpoints that plan on top of them. Without audio, a skill only heard is
// one with nothing to practice.
func (s *Server) skillState(ctx context.Context, now time.Time, audio bool) (SkillMap, *skills.Graph, map[string]skills.Estimate, error) {
	rows, err := s.db.Skills(ctx)
	if err != nil {
		return SkillMap{}, nil, nil, err
	}
	tags, err := s.db.ItemSkillTags(ctx)
	if err != nil {
		return SkillMap{}, nil, nil, err
	}
	attempts, err := s.db.FirstTries(ctx)
	if err != nil {
		return SkillMap{}, nil, nil, err
	}

	est := skills.Mastery(attempts, tags, now)
	list := make([]skills.Skill, len(rows))
	pos := make(map[string]int, len(rows))
	out := SkillMap{Skills: make([]SkillView, len(rows))}
	for i, r := range rows {
		list[i] = skills.Skill{ID: r.Slug, Kind: r.Kind, Title: r.Title, Book: r.Book, Lesson: r.LessonNo, Requires: r.Requires}
		pos[r.Slug] = r.Position
		e, ok := est[r.Slug]
		if !ok {
			e = skills.Untested(r.Slug)
		}
		out.Skills[i] = SkillView{SkillRow: r, Mastery: e}
	}
	g := skills.FromStored(list, pos)
	drillable, err := s.db.DrillableSkills(ctx, audio)
	if err != nil {
		return SkillMap{}, nil, nil, err
	}
	g.Empty = map[string]bool{}
	for _, sk := range list {
		if !drillable[sk.ID] {
			g.Empty[sk.ID] = true
		}
	}
	out.Diagnosis = skills.Diagnose(g, est)
	if out.Diagnosis == nil {
		out.Diagnosis = []skills.Finding{}
	}
	return out, g, est, nil
}

func (s *Server) getSkills(w http.ResponseWriter, r *http.Request) {
	m, err := s.skillMap(r.Context(), time.Now().UTC())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not build skill map", err)
		return
	}
	writeJSON(w, http.StatusOK, m)
}

// skillItems returns the study items tagged with a skill, so the weak-spots
// list can send you straight to practice.
func (s *Server) skillItems(w http.ResponseWriter, r *http.Request) {
	if !s.requireSkill(w, r) {
		return
	}
	items, err := s.db.SkillItems(r.Context(), r.PathValue("slug"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read skill items", err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

// skillPracticeItems returns every item that can drill a skill, ready to be
// asked. A practice session picked up again is rebuilt from these: it was
// planned from a diagnosis that has moved since, so the client keeps the plan
// and reads what each item says now.
func (s *Server) skillPracticeItems(w http.ResponseWriter, r *http.Request) {
	if !s.requireSkill(w, r) {
		return
	}
	items, err := s.db.SkillPracticeItems(r.Context(), r.PathValue("slug"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read practice items", err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}

// PracticeStep is one skill in a practice session, with the items chosen for
// it.
type PracticeStep struct {
	skills.Step
	Title   string               `json:"title"`
	Mastery skills.Estimate      `json:"mastery"`
	Items   []store.PracticeItem `json:"items"`
}

// Practice is a planned session: what to drill, in what order, and why.
type Practice struct {
	Steps []PracticeStep `json:"steps"`
}

// Items per step. The skill you asked for, or a root cause, gets the most;
// prerequisites get enough to show whether they are the problem.
const (
	itemsForFocus = 5
	itemsOther    = 3
	itemsMax      = 20
)

// practice plans a session. ?skill= drills toward one skill, prerequisites
// first; without it, the session is built from the diagnosis.
func (s *Server) practice(w http.ResponseWriter, r *http.Request) {
	// ?audio=0 is a browser with no way to play Korean. A listening drill there
	// is a blank with no clue, so it must not use up a place in the session.
	audio := r.URL.Query().Get("audio") != "0"

	m, g, est, err := s.skillState(r.Context(), time.Now().UTC(), audio)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not build skill map", err)
		return
	}
	var steps []skills.Step
	if target := r.URL.Query().Get("skill"); target != "" {
		if _, ok := g.Get(target); !ok {
			writeError(w, http.StatusNotFound, "no such skill", nil)
			return
		}
		steps = skills.PlanFor(g, est, target)
	} else {
		steps = skills.AutoPlan(g, m.Diagnosis, 3)
	}
	records, err := s.db.ItemRecords(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read how items have gone", err)
		return
	}

	out := Practice{Steps: []PracticeStep{}}
	isFocus := func(st skills.Step) bool {
		return st.Reason == skills.ReasonTarget || st.Reason == skills.ReasonRoot || st.Reason == skills.ReasonMissed
	}

	// Items are chosen in two passes, though the steps keep their order. The
	// skills a session is for choose first: foundations share whatever is
	// left, so a long chain of prerequisites can never crowd the target out
	// of its own session. An item tagged with several skills is drilled once,
	// under the first step that chose it; seeing it again right after its
	// answer was shown tests nothing, and the repeat would not be scored.
	picked := make([][]store.PracticeItem, len(steps))
	used := map[skills.ItemRef]bool{}
	total := 0
	choose := func(i, n int) error {
		items, err := s.db.SkillPracticeItems(r.Context(), steps[i].Skill)
		if err != nil {
			return err
		}
		items = slices.DeleteFunc(items, func(p store.PracticeItem) bool {
			return used[p.Ref()] || (!audio && isListening(p))
		})
		picked[i] = pickItems(items, records, max(min(n, itemsMax-total), 0))
		for _, p := range picked[i] {
			used[p.Ref()] = true
		}
		total += len(picked[i])
		return nil
	}
	for _, focus := range []bool{true, false} {
		n := itemsOther
		if focus {
			n = itemsForFocus
		}
		order := make([]int, 0, len(steps))
		for i, st := range steps {
			if isFocus(st) == focus {
				order = append(order, i)
			}
		}
		if !focus {
			// What is left goes to the weakest first. In teaching order, a few
			// shaky vowels used it up before a weak direct prerequisite.
			slices.SortStableFunc(order, func(a, b int) int {
				return compareNeed(est, steps[a].Skill, steps[b].Skill)
			})
		}
		for _, i := range order {
			if err := choose(i, n); err != nil {
				writeError(w, http.StatusInternalServerError, "could not read practice items", err)
				return
			}
		}
	}

	for i, st := range steps {
		if len(picked[i]) == 0 {
			if st.Reason == skills.ReasonTarget {
				// Nothing drills the skill that was asked for. Offering its
				// prerequisites instead would be a session about something
				// else under this one's name.
				out.Steps = []PracticeStep{}
				break
			}
			continue // a skill with nothing to drill yet cannot be practiced
		}
		sk, _ := g.Get(st.Skill)
		e, ok := est[st.Skill]
		if !ok {
			e = skills.Untested(st.Skill)
		}
		out.Steps = append(out.Steps, PracticeStep{Step: st, Title: sk.Title, Mastery: e, Items: picked[i]})
	}
	writeJSON(w, http.StatusOK, out)
}

// compareNeed orders skills by how much they need practice: weak ones, then
// ones never tried, then shaky, the lowest mastery first within each.
func compareNeed(est map[string]skills.Estimate, a, b string) int {
	need := func(id string) (int, float64) {
		e, ok := est[id]
		switch {
		case !ok || e.Status == skills.StatusUntested:
			return 1, 0
		case e.Status == skills.StatusWeak:
			return 0, e.Mastery
		default:
			return 2, e.Mastery
		}
	}
	ra, ma := need(a)
	rb, mb := need(b)
	return cmp.Or(cmp.Compare(ra, rb), cmp.Compare(ma, mb))
}

// isListening reports whether an item is answered from a sound.
func isListening(p store.PracticeItem) bool {
	var payload struct {
		Speak string `json:"speak"`
	}
	return len(p.Payload) > 0 && json.Unmarshal(p.Payload, &payload) == nil && payload.Speak != ""
}

// pickItems prefers, in order: items that tested this skill first, items last
// answered wrong, items never tried, and then whatever was seen longest ago.
// Recall cards are taken only when exercises run out, since a vocab skill is
// the only place they are the point.
func pickItems(items []store.PracticeItem, records map[skills.ItemRef]store.ItemRecord, n int) []store.PracticeItem {
	rank := func(p store.PracticeItem) int {
		r := 0
		if !p.Primary {
			r += 100
		}
		record := records[p.Ref()]
		switch {
		case record.LastCorrect != nil && !*record.LastCorrect:
			r += 0
		case record.Attempts == 0:
			r += 10
		default:
			r += 20
		}
		return r
	}
	sorted := slices.Clone(items)
	slices.SortStableFunc(sorted, func(a, b store.PracticeItem) int {
		if d := rank(a) - rank(b); d != 0 {
			return d
		}
		return cmp.Compare(deref(records[a.Ref()].LastAt), deref(records[b.Ref()].LastAt))
	})
	if len(sorted) > n {
		sorted = sorted[:n]
	}
	return sorted
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// skillHistory is the skill's mastery at the end of each day it was practiced.
func (s *Server) skillHistory(w http.ResponseWriter, r *http.Request) {
	if !s.requireSkill(w, r) {
		return
	}
	tags, err := s.db.ItemSkillTags(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read tags", err)
		return
	}
	attempts, err := s.db.FirstTries(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read attempts", err)
		return
	}
	points := skills.History(attempts, tags, r.PathValue("slug"), time.Local, time.Now())
	if points == nil {
		points = []skills.Point{}
	}
	writeJSON(w, http.StatusOK, points)
}

// requireSkill answers 404 for a slug that names no live skill, so a stale or
// mistyped link reads as "not found" rather than as a skill with no items.
func (s *Server) requireSkill(w http.ResponseWriter, r *http.Request) bool {
	ok, err := s.db.SkillExists(r.Context(), r.PathValue("slug"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read skills", err)
		return false
	}
	if !ok {
		writeError(w, http.StatusNotFound, "no such skill", nil)
		return false
	}
	return true
}
