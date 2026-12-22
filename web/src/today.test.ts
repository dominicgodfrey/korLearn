import assert from "node:assert/strict";
import { test } from "node:test";

import type { Chapter } from "./api.ts";
import { MODULES } from "./modules.ts";
import { plan, whenDue } from "./today.ts";

const next = { lesson: { id: 3 } as Chapter, spec: MODULES.find((m) => m.mode === "grammar")! };
const none = { due: 0, review: 0 };

test("words due come first, then the lesson", () => {
  assert.deepEqual(plan({ due: 12, review: 12 }, undefined, next, undefined), {
    to: "/review",
    resumes: false,
    holds: "12 words back for review, then Patterns.",
    short: true,
  });
  assert.equal(
    plan({ due: 1, review: 1 }, undefined, next, { done: 1, total: 4 })?.holds,
    "1 word back for review, then the rest of Patterns.",
  );
  assert.equal(plan({ due: 2, review: 2 }, undefined, null, undefined)?.holds, "2 words back for review.");
});

test("a review that will not get through them all says so", () => {
  assert.equal(
    plan({ due: 38, review: 20 }, undefined, null, undefined)?.holds,
    "20 of the 38 words back for review.",
  );
});

test("a review left part way goes on, whatever is due", () => {
  assert.deepEqual(plan(none, { done: 3, total: 12 }, next, undefined), {
    to: "/review",
    resumes: true,
    holds: "9 words left to review, then Patterns.",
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
