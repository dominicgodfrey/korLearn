import assert from "node:assert/strict";
import { test } from "node:test";

import type { Chapter, StudyMode } from "./api.ts";
import { MODULES } from "./modules.ts";
import { afterwards, enoughToday, plan, whenDue, whyNothingNext } from "./today.ts";

const next = { lesson: { id: 3 } as Chapter, spec: MODULES.find((m) => m.mode === "grammar")! };
const none = { due: 0, review: 0, duePatterns: 0 };

test("words due come first, then the lesson", () => {
  assert.deepEqual(plan({ due: 12, review: 12, duePatterns: 0 }, undefined, next, undefined), {
    to: "/review",
    resumes: false,
    holds: "12 words to review, then Patterns.",
    review: true,
    short: true,
  });
  assert.equal(
    plan({ due: 1, review: 1, duePatterns: 0 }, undefined, next, { done: 1, total: 4 })?.holds,
    "1 word to review, then the rest of Patterns.",
  );
  assert.equal(plan({ due: 2, review: 2, duePatterns: 0 }, undefined, null, undefined)?.holds, "2 words to review.");
});

test("a review that will not get through them all says so", () => {
  assert.equal(
    plan({ due: 38, review: 20, duePatterns: 0 }, undefined, null, undefined)?.holds,
    "20 of 38 words to review.",
  );
});

test("what is due is called what it is", () => {
  const holds = (due: number, review: number, duePatterns: number) =>
    plan({ due, review, duePatterns }, undefined, null, undefined)?.holds;
  assert.equal(holds(10, 10, 2), "8 words and 2 patterns to review.");
  assert.equal(holds(2, 2, 1), "1 word and 1 pattern to review.");
  assert.equal(holds(3, 3, 3), "3 patterns to review.");
  assert.equal(holds(43, 20, 5), "20 of 43 words and patterns to review.");
  assert.equal(holds(24, 20, 24), "20 of 24 patterns to review.");
});

test("a review left part way goes on, whatever is due", () => {
  assert.deepEqual(plan(none, { done: 3, total: 12 }, next, undefined), {
    to: "/review",
    resumes: true,
    holds: "9 left to review, then Patterns.",
    review: true,
    short: false,
  });
});

test("with nothing due, the next step", () => {
  const fresh = plan(none, undefined, next, undefined);
  assert.equal(fresh?.to, "/chapters/3/grammar");
  assert.equal(fresh?.resumes, false);
  assert.ok(fresh?.holds.startsWith("Patterns. "));
  const begun = plan(none, undefined, next, { done: 5, total: 12 });
  assert.equal(begun?.holds, "Picking up Patterns, 5 of 12 done.");
  assert.equal(begun?.resumes, true);
  assert.equal(plan(none, undefined, next, { done: 0, total: 9 })?.holds, "Picking up Patterns.");
});

test("nothing at all is done for today", () => {
  assert.equal(plan(none, undefined, null, undefined), null);
});

test("when words are due", () => {
  const now = new Date(2026, 11, 22, 23, 30); // a Tuesday
  assert.equal(whenDue("2026-12-23", now), "tomorrow");
  assert.equal(whenDue("2026-12-25", now), "on Friday");
  assert.equal(whenDue("2026-12-28", now), "on Monday");
  assert.equal(whenDue("2026-12-29", now), "on December 29");
  assert.equal(whenDue("2027-01-05", now), "on January 5");
});

/** A lesson with these modes finished, each once and at the time given. */
function lesson(id: number, finished: Partial<Record<StudyMode, string>> = {}, sessions = 1): Chapter {
  return {
    id,
    book: "Integrated Korean Beginning 1",
    lessonNo: id,
    position: id,
    title: `Lesson ${id}`,
    deadlineAt: null,
    counts: { byEar: 0, vocab: 5, grammar: 2, exercises: 4, passages: 1 },
    progress: MODULES.map(({ mode }) => ({
      mode,
      sessions: finished[mode] ? sessions : 0,
      lastEndedAt: finished[mode] ?? null,
      bestScore: null,
    })),
  };
}

const now = new Date(2026, 11, 22, 21, 0);
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString();
const silent = { vocab_flip: at(21), vocab_learn: at(21), grammar: at(21) };

test("a lesson finished today is enough, and so is a review with a step", () => {
  const whole = lesson(1, { ...silent, speak: at(22), comprehension: at(22) });
  assert.equal(enoughToday([whole, lesson(2)], null, true, now), "You finished Beginning 1, Lesson\u00a01 today.");
  const some = [lesson(1, { grammar: at(22, 0) })];
  assert.equal(enoughToday(some, null, true, now), null);
  assert.equal(enoughToday(some, at(21, 23), true, now), null);
  assert.equal(enoughToday(some, at(22), true, now), "You did your review and finished a step today.");
  assert.equal(enoughToday([lesson(1, { grammar: at(21, 23) })], at(22), true, now), null);
});

test("what cannot be run here keeps no lesson open, and an old lesson is not finished twice", () => {
  const read = lesson(1, { ...silent, comprehension: at(22) });
  assert.equal(enoughToday([read], null, true, now), null);
  assert.equal(enoughToday([read], null, false, now), "You finished Beginning 1, Lesson\u00a01 today.");
  const old = lesson(1, { ...silent, speak: at(21), comprehension: at(22) }, 2);
  assert.equal(enoughToday([old], null, true, now), null);
});

test("flashcards finish nothing, and of two lessons finished today it is the latest", () => {
  const done = { vocab_learn: at(20), grammar: at(20), speak: at(20), comprehension: at(20) };
  assert.equal(enoughToday([lesson(1, { ...done, vocab_flip: at(22) })], null, true, now), null);
  assert.equal(enoughToday([lesson(1, { vocab_flip: at(22) })], at(22), true, now), null);
  const two = [
    lesson(1, { ...done, comprehension: at(22, 9) }),
    lesson(2, { ...done, comprehension: at(22, 20) }),
    lesson(3, { ...done, comprehension: at(22, 15) }),
  ];
  assert.equal(enoughToday(two, null, true, now), "You finished Beginning 1, Lesson\u00a02 today.");
});

test("what comes after a good place to stop", () => {
  assert.equal(afterwards(next, 3, undefined), "Next is Patterns.");
  assert.equal(afterwards(next, 3, { done: 1, total: 4 }), "Next is the rest of Patterns.");
  assert.equal(afterwards({ ...next, lesson: lesson(2) }, 1, undefined), "Next is Patterns, in Beginning 1, Lesson\u00a02.");
});

test("with nothing next, why", () => {
  const all = lesson(2, { ...silent, speak: at(21), comprehension: at(21) });
  assert.equal(whyNothingNext([all], []), "Every lesson is finished.");
  assert.equal(whyNothingNext([lesson(1), all], []), "You are at the end of the last lesson.");
  assert.match(whyNothingNext([all], ["Letters by ear", "Listen and repeat"]), /Only listening steps are left: Letters by ear and Listen and repeat\. .*voice/);
});
