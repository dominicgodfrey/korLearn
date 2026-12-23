package skills

import (
	"slices"
	"sort"
)

// Finding kinds.
const (
	// FindingRoot: a weak or shaky skill with nothing weak upstream of it.
	// Practising it is the fix; everything in Explains should improve with it.
	FindingRoot = "root"
	// FindingMissed: a pattern that is not weak, with a miss not yet put right.
	// Small, but it is what a tutor would go back to next.
	FindingMissed = "missed"
	// FindingProbe: a prerequisite that has never been practised, sitting
	// upstream of a root. It might be the real cause, and the only way to know
	// is a few items on it. Suggested, never assumed.
	FindingProbe = "probe"
)

// Finding is one entry in the weak-spots list.
type Finding struct {
	Kind  string   `json:"kind"`
	Skill Estimate `json:"skill"`
	// Explains lists the weak skills downstream of this one, which are
	// expected to recover once it does. Empty for a weakness that is local.
	Explains []string `json:"explains"`
	// Score orders findings: how weak, times how much depends on it.
	Score float64 `json:"score"`
}

// suspect reports whether a skill could be what is going wrong. One that is
// shaky only because it has been tried once or twice is not: every answer so
// far was right, and calling it the root cause of someone else's misses would
// be blaming it for being new.
func suspect(e Estimate) bool {
	return e.Status == StatusWeak || (e.Status == StatusShaky && e.Misses > 0)
}

// causes returns the upstream skills that could be behind trouble with id,
// nearest first. It does not look past a solid one: someone who gets final
// consonants right has what final consonants need, so a slip with the vowels
// under them is not why linking fails.
func causes(g *Graph, est map[string]Estimate, id string) []string {
	return g.upstream(id, func(a string) bool { return lookup(est, a).Status == StatusSolid })
}

// Diagnose turns mastery estimates into a short, ordered list of what to work
// on, pointing upstream the way a tutor would.
//
// A skill being weak is a symptom; the question is whether its cause is local.
// So for every weak skill the diagnosis looks at everything it requires,
// transitively, as far as the nearest solid skill. If something upstream is also weak or shaky, the upstream
// skill is the finding and the weak one is listed under it as something it
// explains. Only the most upstream suspects become findings, so practising
// them in the order given never means practising something whose own
// foundations are known to be shaky.
//
// Shaky skills are roots only when something weak depends on them. Shaky with
// nothing failing downstream is ordinary learning in progress, and is named only
// for a miss not yet put right. A set of words is not named for that: each word
// comes back by itself in review.
//
// The order is the one order of what to work on. Progress lists these findings as
// they come, less the probes, and AutoPlan practices them so, which is why the
// two always agree on what comes first.
func Diagnose(g *Graph, est map[string]Estimate) []Finding {
	get := func(id string) Estimate {
		if e, ok := est[id]; ok && !g.Empty[id] {
			return e
		}
		return Untested(id)
	}

	// Descendants that are weak, per skill, via what could be their cause.
	weakBelow := map[string][]string{}
	upstream := map[string][]string{}
	for _, s := range g.Skills {
		anc := causes(g, est, s.ID)
		upstream[s.ID] = anc
		if get(s.ID).Status != StatusWeak {
			continue
		}
		for _, a := range anc {
			weakBelow[a] = append(weakBelow[a], s.ID)
		}
	}

	hasSuspectAbove := func(id string) bool {
		return slices.ContainsFunc(upstream[id], func(a string) bool { return suspect(get(a)) })
	}

	var out []Finding
	isRoot := map[string]bool{}
	for _, s := range g.Skills {
		e := get(s.ID)
		if !suspect(e) {
			continue
		}
		if e.Status == StatusShaky && len(weakBelow[s.ID]) == 0 {
			continue
		}
		if hasSuspectAbove(s.ID) {
			continue
		}
		isRoot[s.ID] = true
		out = append(out, Finding{
			Kind:     FindingRoot,
			Skill:    e,
			Explains: nonNil(weakBelow[s.ID]),
			Score:    (1 - e.Mastery) * float64(1+len(weakBelow[s.ID])),
		})
	}

	for _, s := range g.Skills {
		// A weak one that is no root is under a finding already.
		if e := get(s.ID); e.Unmended && e.Status != StatusWeak && !isRoot[s.ID] && s.Kind != KindVocab {
			out = append(out, Finding{Kind: FindingMissed, Skill: e, Explains: []string{}, Score: 1 - e.Mastery})
		}
	}

	// Probes: untested direct prerequisites of a root, a couple per root as in
	// PlanFor. Untested grandparents are not probed: otherwise one miss in
	// Beginning 1 would list all of Hangul. Scored below any root with the
	// same reach, since there is no evidence against them yet.
	probes := map[string][]string{}
	for _, s := range g.Skills {
		if !isRoot[s.ID] {
			continue
		}
		checks := 0
		for _, r := range s.Requires {
			if checks == maxUntestedChecks {
				break
			}
			if get(r).Status == StatusUntested && !g.Empty[r] {
				probes[r] = append(probes[r], s.ID)
				checks++
			}
		}
	}
	for id, roots := range probes {
		explains := slices.Clone(roots)
		for _, r := range roots {
			explains = append(explains, weakBelow[r]...)
		}
		slices.Sort(explains)
		explains = slices.Compact(explains)
		out = append(out, Finding{
			Kind:     FindingProbe,
			Skill:    get(id),
			Explains: explains,
			Score:    0.25 * float64(len(explains)),
		})
	}

	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Score != out[j].Score {
			return out[i].Score > out[j].Score
		}
		return out[i].Skill.Skill < out[j].Skill.Skill
	})
	return out
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}
