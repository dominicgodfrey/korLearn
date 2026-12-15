package api

import (
	"cmp"
	"context"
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
	m, _, _, err := s.skillState(ctx, now)
	return m, err
}

// skillState is skillMap plus the graph and estimates it was built from, for
// the endpoints that plan on top of them.
func (s *Server) skillState(ctx context.Context, now time.Time) (SkillMap, *skills.Graph, map[string]skills.Estimate, error) {
	rows, err := s.db.Skills(ctx)
	if err != nil {
		return SkillMap{}, nil, nil, err
	}
	tags, err := s.db.ItemSkillTags(ctx)
	if err != nil {
		return SkillMap{}, nil, nil, err
	}
	attempts, err := s.db.FirstAttempts(ctx)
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
	m, g, est, err := s.skillState(r.Context(), time.Now().UTC())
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
		steps = skills.AutoPlan(g, est, m.Diagnosis, 3)
	}

	out := Practice{Steps: []PracticeStep{}}
	// The skills a session is for get their items first: foundations share
	// whatever is left, so a long chain of prerequisites can never crowd the
	// target out of its own session.
	focus := 0
	for _, st := range steps {
		if st.Reason == skills.ReasonTarget || st.Reason == skills.ReasonRoot {
			focus++
		}
	}
	otherBudget := max(itemsMax-focus*itemsForFocus, 0)
	total := 0
	for _, st := range steps {
		if total >= itemsMax {
			break
		}
		items, err := s.db.SkillPracticeItems(r.Context(), st.Skill)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "could not read practice items", err)
			return
		}
		isFocus := st.Reason == skills.ReasonTarget || st.Reason == skills.ReasonRoot
		n := min(itemsOther, otherBudget)
		if isFocus {
			n = itemsForFocus
		}
		picked := pickItems(items, min(n, itemsMax-total))
		if !isFocus {
			otherBudget -= len(picked)
		}
		if len(picked) == 0 {
			continue // a skill with nothing to drill yet cannot be practiced
		}
		sk, _ := g.Get(st.Skill)
		e, ok := est[st.Skill]
		if !ok {
			e = skills.Untested(st.Skill)
		}
		out.Steps = append(out.Steps, PracticeStep{Step: st, Title: sk.Title, Mastery: e, Items: picked})
		total += len(picked)
	}
	writeJSON(w, http.StatusOK, out)
}

// pickItems prefers, in order: items that tested this skill first, items last
// answered wrong, items never tried, and then whatever was seen longest ago.
// Recall cards are taken only when exercises run out, since a vocab skill is
// the only place they are the point.
func pickItems(items []store.PracticeItem, n int) []store.PracticeItem {
	rank := func(p store.PracticeItem) int {
		r := 0
		if !p.Primary {
			r += 100
		}
		switch {
		case p.Record.LastCorrect != nil && !*p.Record.LastCorrect:
			r += 0
		case p.Record.Attempts == 0:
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
		return cmp.Compare(deref(a.Record.LastAt), deref(b.Record.LastAt))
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
	attempts, err := s.db.FirstAttempts(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read attempts", err)
		return
	}
	points := skills.History(attempts, tags, r.PathValue("slug"), time.Local)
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
