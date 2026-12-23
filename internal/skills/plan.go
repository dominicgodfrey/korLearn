package skills

import "slices"

// Step reasons, in the words the practice screen shows.
const (
	ReasonFoundation = "foundation" // a weak or untried prerequisite of the target
	ReasonTarget     = "target"     // the skill asked for
	ReasonRoot       = "weak spot"  // a root cause from the diagnosis
	ReasonMissed     = "missed"     // a miss not yet put right
	ReasonProbe      = "check"      // an untested prerequisite worth a few items
	ReasonFollowUp   = "follow-up"  // a weak skill the root explains, to confirm the fix
)

// Step is one skill in a practice plan.
type Step struct {
	Skill  string `json:"skill"`
	Reason string `json:"reason"`
}

// PlanFor orders practice toward one skill the way a tutor would: shaky or
// untried prerequisites first, upstream before downstream, then the skill.
// Solid prerequisites are skipped; drilling what you already know is the
// opposite of targeted.
// maxUntestedChecks caps how many untested direct prerequisites PlanFor checks.
const maxUntestedChecks = 2

func PlanFor(g *Graph, est map[string]Estimate, target string) []Step {
	if _, ok := g.Get(target); !ok {
		return nil
	}
	var steps []Step
	// Weak and shaky ancestors are drilled however far upstream they are, up to
	// the first solid one: evidence says they need it. Untested ones are only checked when they
	// are direct prerequisites, a couple at a time; otherwise a skill deep in
	// the course would spend the whole session on foundations nobody has
	// shown a problem with (all of Hangul, for anything in Beginning 1).
	sk, _ := g.Get(target)
	direct := map[string]bool{}
	for _, r := range sk.Requires {
		direct[r] = true
	}
	checks := 0
	for _, a := range causes(g, est, target) {
		if g.Empty[a] {
			continue
		}
		e := lookup(est, a)
		switch {
		case e.Status == StatusWeak || e.Status == StatusShaky:
			steps = append(steps, Step{Skill: a, Reason: ReasonFoundation})
		case e.Status == StatusUntested && direct[a] && checks < maxUntestedChecks:
			steps = append(steps, Step{Skill: a, Reason: ReasonProbe})
			checks++
		}
	}
	steps = append(steps, Step{Skill: target, Reason: ReasonTarget})
	return topo(g, steps)
}

// AutoPlan builds a session from the first maxFindings findings: what to work on
// in the diagnosis's own order, then the probes, which are only guesses, and then a
// couple of the skills each root explains, so the session ends on the thing that
// was failing and shows whether fixing the root helped.
func AutoPlan(g *Graph, findings []Finding, maxFindings int) []Step {
	var fixes, probes, followUps []Step
	seen := map[string]bool{}
	add := func(to *[]Step, id, reason string) {
		if !seen[id] {
			seen[id] = true
			*to = append(*to, Step{Skill: id, Reason: reason})
		}
	}
	findings = findings[:min(maxFindings, len(findings))]
	for _, f := range findings {
		switch f.Kind {
		case FindingProbe:
			add(&probes, f.Skill.Skill, ReasonProbe)
		case FindingMissed:
			add(&fixes, f.Skill.Skill, ReasonMissed)
		default:
			add(&fixes, f.Skill.Skill, ReasonRoot)
		}
	}
	for _, f := range findings {
		if f.Kind == FindingRoot {
			for _, x := range f.Explains[:min(2, len(f.Explains))] {
				add(&followUps, x, ReasonFollowUp)
			}
		}
	}
	return slices.Concat(fixes, probes, topo(g, followUps))
}

func lookup(est map[string]Estimate, id string) Estimate {
	if e, ok := est[id]; ok {
		return e
	}
	return Untested(id)
}

// topo reorders steps so every skill comes after the steps it (transitively)
// requires, keeping the given order wherever the graph allows (Kahn's
// algorithm, always taking the earliest ready step).
func topo(g *Graph, steps []Step) []Step {
	n := len(steps)
	before := make([][]bool, n) // before[i][j]: step j must come before step i
	for i := range steps {
		before[i] = make([]bool, n)
		anc := g.Ancestors(steps[i].Skill)
		for j := range steps {
			before[i][j] = i != j && slices.Contains(anc, steps[j].Skill)
		}
	}
	done := make([]bool, n)
	out := make([]Step, 0, n)
	for len(out) < n {
		for i := range steps {
			if done[i] {
				continue
			}
			ready := true
			for j := range steps {
				if before[i][j] && !done[j] {
					ready = false
					break
				}
			}
			if ready {
				done[i] = true
				out = append(out, steps[i])
				break
			}
		}
	}
	return out
}
