package api

import (
	"context"
	"net/http"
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
	rows, err := s.db.Skills(ctx)
	if err != nil {
		return SkillMap{}, err
	}
	tags, err := s.db.ItemSkillTags(ctx)
	if err != nil {
		return SkillMap{}, err
	}
	attempts, err := s.db.FirstAttempts(ctx)
	if err != nil {
		return SkillMap{}, err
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
	out.Diagnosis = skills.Diagnose(skills.FromStored(list, pos), est)
	if out.Diagnosis == nil {
		out.Diagnosis = []skills.Finding{}
	}
	return out, nil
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
	items, err := s.db.SkillItems(r.Context(), r.PathValue("slug"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, "could not read skill items", err)
		return
	}
	writeJSON(w, http.StatusOK, items)
}
