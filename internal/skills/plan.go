package skills

import (
	"slices"
	"time"
)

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

// Point is a skill's mastery as of the end of one day of practice.
type Point struct {
	Day      string  `json:"day"`
	Mastery  float64 `json:"mastery"`
	Evidence float64 `json:"evidence"`
	Status   string  `json:"status"`
}

// History replays the model day by day: for each day with practice on the
// skill, the estimate as it stood at the end of that day. Recomputed from
// scratch per day, which is wasteful and does not matter at one learner's
// scale; it guarantees the curve is exactly the model, not an approximation.
//
// Days are local days in loc, the same calendar the dashboard counts practice
// in: evening study in New York is already tomorrow in UTC, and bucketing it
// there would date the point a day late. A nil loc means UTC. now caps the last
// day, which is otherwise faded by the hours still to come.
func History(attempts []Attempt, tags map[ItemRef][]string, skill string, loc *time.Location, now time.Time) []Point {
	if loc == nil {
		loc = time.UTC
	}
	touches := func(a Attempt) bool { return slices.Contains(tags[ItemRef{a.ItemType, a.ItemID}], skill) }
	var days []string
	for _, a := range attempts {
		if touches(a) {
			d := a.At.In(loc).Format(time.DateOnly)
			if len(days) == 0 || days[len(days)-1] != d {
				days = append(days, d)
			}
		}
	}
	slices.Sort(days)
	days = slices.Compact(days)

	sorted := slices.Clone(attempts)
	slices.SortStableFunc(sorted, func(a, b Attempt) int { return a.At.Compare(b.At) })

	var out []Point
	for _, d := range days {
		// The last instant of the local day. AddDate rather than 24 hours, so
		// a day with a daylight-saving change still ends at midnight.
		start, _ := time.ParseInLocation(time.DateOnly, d, loc)
		end := start.AddDate(0, 0, 1).Add(-time.Nanosecond)
		if end.After(now) {
			// Today is not over: its point is the figure shown everywhere else.
			end = now
		}
		n, _ := slices.BinarySearchFunc(sorted, end, func(a Attempt, t time.Time) int {
			if a.At.After(t) {
				return 1
			}
			return -1
		})
		e := lookup(Mastery(sorted[:n], tags, end), skill)
		out = append(out, Point{Day: d, Mastery: e.Mastery, Evidence: e.Evidence, Status: e.Status})
	}
	return out
}
