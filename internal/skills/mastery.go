package skills

import (
	"math"
	"time"
)

// Attempt is the slice of an attempts row the mastery model reads. Callers pass
// only the first attempt at each item within each session, the same basis the
// rest of the stats use, so re-drilling within a session does not count twice.
type Attempt struct {
	ItemType string
	ItemID   int64
	Stage    string
	Correct  bool
	At       time.Time
}

// ItemRef names a study item by its database id.
type ItemRef struct {
	Type string
	ID   int64
}

// Status buckets a mastery estimate for display and for the diagnosis.
const (
	StatusUntested = "untested"
	StatusWeak     = "weak"
	StatusShaky    = "shaky"
	StatusSolid    = "solid"
)

// Estimate is one skill's mastery.
type Estimate struct {
	Skill string `json:"skill"`
	// Mastery is the estimated probability of getting an item on this skill
	// right, between 0 and 1. With no evidence it is the 0.5 prior.
	Mastery float64 `json:"mastery"`
	// Evidence is the weighted number of attempts behind the estimate, after
	// recency decay and blame sharing. It is what separates "weak" from
	// "never practiced".
	Evidence float64 `json:"evidence"`
	// Attempts is the plain count of attempts on items tagged with the skill.
	Attempts int    `json:"attempts"`
	Status   string `json:"status"`
	// Missed is false when every answer so far was right, so that a skill which
	// is shaky only for being new, or long ago, is not called a problem.
	Missed bool       `json:"missed"`
	LastAt *time.Time `json:"lastAt"`
}

// Model parameters. Deliberately few and named, so that a change to how
// mastery is judged is a one-line diff with a reason next to it.
const (
	// HalfLife: an attempt this old counts half as much as one made today.
	// A month is long enough that a quiet week does not erase what you knew,
	// and short enough that last semester's mistakes stop defining you.
	HalfLife = 30 * 24 * time.Hour
	// MinEvidence below this is "untested" rather than weak or solid. A shade
	// under one full answer, because evidence decays from the moment it is
	// recorded: at exactly 1, a single typed answer would read "untested" a
	// millisecond later instead of for the few days it should count.
	MinEvidence = 0.9
	// Thresholds on Mastery for the status buckets.
	SolidAt = 0.8
	ShakyAt = 0.6
	// blameFloor keeps a strong skill from being entirely excused for a miss.
	blameFloor = 0.05
	// blamePasses: re-splitting converges quickly; three passes is plenty.
	blamePasses = 3
)

// stageWeight discounts recognition-level evidence. A flip card is
// self-graded and multiple choice can be guessed; neither says as much as
// producing the answer.
func stageWeight(stage string) float64 {
	switch stage {
	case "flip", "mc":
		return 0.5
	default:
		return 1
	}
}

// Mastery estimates every tagged skill from attempt history.
//
// The model is conjunctive: an item needs every skill it is tagged with. So a
// correct answer is full evidence for each of them, while a wrong answer only
// says that at least one was missing. Blame for a miss is shared out in two
// passes: the first splits it evenly (primary skill weighted double), and each
// later pass re-splits it in proportion to how weak each skill looked after the
// pass before. That is how a miss
// on 갔었는데 lands on the double past when the 어/아 form is solid elsewhere,
// and on the 어/아 form when it is not.
//
// Each skill's estimate is a Beta(1,1) posterior mean — (successes + 1) /
// (evidence + 2) — so one lucky answer reads as "shaky", not "solid".
func Mastery(attempts []Attempt, tags map[ItemRef][]string, now time.Time) map[string]Estimate {
	est := pass(attempts, tags, now, nil)
	for range blamePasses - 1 {
		est = pass(attempts, tags, now, est)
	}
	return est
}

func pass(attempts []Attempt, tags map[ItemRef][]string, now time.Time, prior map[string]Estimate) map[string]Estimate {
	type acc struct {
		succ, n float64
		count   int
		last    time.Time
	}
	accs := map[string]*acc{}
	get := func(id string) *acc {
		a := accs[id]
		if a == nil {
			a = &acc{}
			accs[id] = a
		}
		return a
	}

	for _, at := range attempts {
		ids := tags[ItemRef{at.ItemType, at.ItemID}]
		if len(ids) == 0 {
			continue
		}
		w := stageWeight(at.Stage)
		if age := now.Sub(at.At); age > 0 {
			w *= math.Exp2(-float64(age) / float64(HalfLife))
		}

		for _, id := range ids {
			a := get(id)
			a.count++
			if at.At.After(a.last) {
				a.last = at.At
			}
		}
		if at.Correct {
			for _, id := range ids {
				a := get(id)
				a.succ += w
				a.n += w
			}
			continue
		}

		// Share the miss. Without a prior pass, the primary skill takes twice
		// the share of each supporting one: the item was written to test it.
		shares := make([]float64, len(ids))
		var total float64
		for i, id := range ids {
			switch {
			case prior != nil:
				// Squared, so blame concentrates on the clearly weaker
				// skill instead of being smeared across all of them.
				weak := 1 - prior[id].Mastery
				shares[i] = weak*weak + blameFloor
			case i == 0:
				shares[i] = 2
			default:
				shares[i] = 1
			}
			total += shares[i]
		}
		for i, id := range ids {
			get(id).n += w * shares[i] / total
		}
	}

	out := make(map[string]Estimate, len(accs))
	for id, a := range accs {
		e := Estimate{
			Skill:    id,
			Mastery:  (a.succ + 1) / (a.n + 2),
			Evidence: a.n,
			Attempts: a.count,
		}
		if !a.last.IsZero() {
			last := a.last
			e.LastAt = &last
		}
		e.Status = status(e)
		e.Missed = missed(e)
		out[id] = e
	}
	return out
}

// status buckets the estimate by its whole percentage, which is what the
// screen shows. Whole-number evidence lands exactly on the thresholds — three
// right answers are 0.8 — and any decay at all then falls a hair short, so
// comparing the raw figure labelled a skill "Shaky · 80%".
func status(e Estimate) string {
	mastery := math.Round(e.Mastery*100) / 100
	switch {
	case e.Evidence < MinEvidence:
		return StatusUntested
	case mastery >= SolidAt:
		return StatusSolid
	case mastery >= ShakyAt:
		return StatusShaky
	default:
		return StatusWeak
	}
}

// Untested is the estimate for a skill nothing has touched yet.
func Untested(id string) Estimate {
	return Estimate{Skill: id, Mastery: 0.5, Status: StatusUntested}
}
