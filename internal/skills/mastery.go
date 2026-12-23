package skills

import (
	"math"
	"time"
)

// Attempt is the slice of an attempts row the mastery model reads. Callers pass
// only the first try at each step (a stage of an item, within a session), the
// same basis the rest of the stats use, so re-drilling within a session does not
// count twice. A word picked, built and then typed is three answers, each at its
// stage's weight.
type Attempt struct {
	Session  int64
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
	// right, between 0 and 1. With no evidence it is the 0.5 prior. Until
	// typed answers back it up it stops short of solid; see typedMustAgree.
	Mastery float64 `json:"mastery"`
	// Evidence is the weighted number of attempts behind the estimate, after
	// recency decay and blame sharing. It is what separates "weak" from
	// "never practiced".
	Evidence float64 `json:"evidence"`
	// Attempts is the plain count of attempts on items tagged with the skill.
	Attempts int `json:"attempts"`
	// Misses is how many of those were wrong, whichever skill was to blame. A
	// plain count like Attempts, so the two can be read out as "missed 4 of 6".
	Misses int        `json:"misses"`
	Status string     `json:"status"`
	LastAt *time.Time `json:"lastAt"`
	// Unmended is whether something was missed the last time the skill came up,
	// and not so long ago that it says nothing any more. See unmended.
	Unmended bool `json:"unmended"`
	// typed is the mastery the typed answers give on their own.
	typed float64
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

// recognized reports whether a stage only shows the answer was recognized. A
// flip card is self-graded, multiple choice can be guessed, and a word built from
// tiles was spelled by whoever cut the tiles; none says as much as producing the
// answer. Saying it out loud does produce it, but nobody checked how it came out
// except the person who said it.
func recognized(stage string) bool {
	return stage == "flip" || stage == "mc" || stage == "tiles" || stage == "spoken"
}

// stageWeight discounts recognition-level evidence.
func stageWeight(stage string) float64 {
	if recognized(stage) {
		return 0.5
	}
	return 1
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
	open := unmended(attempts, tags, now)
	for id, e := range est {
		e = typedMustAgree(e)
		e.Status = status(e)
		e.Unmended = open[id]
		est[id] = e
	}
	return est
}

// unmended finds the skills with a miss not yet put right: in the latest session
// that asked for one, some first try at what is there to test it was wrong. A
// session that goes through it without a miss puts it right, whatever the
// estimate still says of older ones. Past one half-life a miss is let go. How
// something sounded to the one who said it is no miss of this kind.
//
// The estimate alone cannot say this. One miss among five right answers leaves a
// skill going well, and nothing would ever send the learner back to it.
func unmended(attempts []Attempt, tags map[ItemRef][]string, now time.Time) map[string]bool {
	latest := map[string]int64{}
	out := map[string]bool{}
	for _, at := range attempts {
		ids := tags[ItemRef{at.ItemType, at.ItemID}]
		if len(ids) == 0 || at.Stage == "spoken" {
			continue
		}
		id := ids[0]
		if s, ok := latest[id]; !ok || s != at.Session {
			latest[id], out[id] = at.Session, false
		}
		out[id] = out[id] || (!at.Correct && now.Sub(at.At) < HalfLife)
	}
	return out
}

// typedMustAgree keeps a skill out of solid until its typed answers, taken by
// themselves, are solid too. Half weight alone does not do this: enough flips
// and multiple choice add up to any figure, and would even bury misspellings
// under it. Solid says you can produce the thing, and only typing shows that.
//
// The figure is held just under the line, not only the label, so the two never
// disagree on screen. Nothing changes for a skill drilled only by typing.
func typedMustAgree(e Estimate) Estimate {
	if percent(e.Mastery) >= SolidAt && percent(e.typed) < SolidAt {
		e.Mastery = SolidAt - 0.01
	}
	return e
}

func pass(attempts []Attempt, tags map[ItemRef][]string, now time.Time, prior map[string]Estimate) map[string]Estimate {
	type acc struct {
		succ, n float64
		// The part of succ and n that came from typed answers.
		typedSucc, typedN float64
		count, misses     int
		last              time.Time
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
		typed := !recognized(at.Stage)
		if age := now.Sub(at.At); age > 0 {
			w *= math.Exp2(-float64(age) / float64(HalfLife))
		}

		for _, id := range ids {
			a := get(id)
			a.count++
			if !at.Correct {
				a.misses++
			}
			if at.At.After(a.last) {
				a.last = at.At
			}
		}
		if at.Correct {
			for _, id := range ids {
				a := get(id)
				a.succ += w
				a.n += w
				if typed {
					a.typedSucc += w
					a.typedN += w
				}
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
			a, share := get(id), w*shares[i]/total
			a.n += share
			if typed {
				a.typedN += share
			}
		}
	}

	out := make(map[string]Estimate, len(accs))
	for id, a := range accs {
		e := Estimate{
			Skill:    id,
			Mastery:  posterior(a.succ, a.n),
			Evidence: a.n,
			Attempts: a.count,
			Misses:   a.misses,
			typed:    posterior(a.typedSucc, a.typedN),
		}
		if !a.last.IsZero() {
			last := a.last
			e.LastAt = &last
		}
		out[id] = e
	}
	return out
}

// posterior is the Beta(1,1) mean after succ successes in n answers' worth of
// evidence.
func posterior(succ, n float64) float64 { return (succ + 1) / (n + 2) }

// percent rounds to the whole percentage the screen shows.
func percent(mastery float64) float64 { return math.Round(mastery*100) / 100 }

// status buckets the estimate by its whole percentage, which is what the
// screen shows. Whole-number evidence lands exactly on the thresholds — three
// right answers are 0.8 — and any decay at all then falls a hair short, so
// comparing the raw figure labelled a skill "Shaky · 80%".
func status(e Estimate) string {
	mastery := percent(e.Mastery)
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
