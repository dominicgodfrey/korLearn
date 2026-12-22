import assert from "node:assert/strict";
import { test } from "node:test";

import { endOfTake } from "./recorder.ts";

/** When a take of these levels, one every 50 ms, would end. */
function endsAt(level: (ms: number) => number): number {
  const over = endOfTake();
  for (let ms = 0; ; ms += 50) if (over(level(ms), ms)) return ms;
}

test("a take ends a moment after the voice does", () => {
  assert.equal(endsAt((ms) => (ms > 1000 && ms <= 2000 ? 0.2 : 0.003)), 3500);
});

test("a pause to think does not end it", () => {
  assert.equal(endsAt((ms) => (ms <= 500 || (ms > 1500 && ms <= 2500) ? 0.2 : 0.003)), 4000);
});

test("saying nothing, or a room too loud to tell, ends at the limit", () => {
  assert.equal(endsAt(() => 0.003), 8000);
  assert.equal(endsAt(() => 0.05), 8000);
});

test("steady noise under a voice is not the voice going on", () => {
  assert.equal(endsAt((ms) => (ms <= 1000 ? 0.3 : 0.03)), 2500);
});
