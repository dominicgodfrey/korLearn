import assert from "node:assert/strict";
import { test } from "node:test";

import { howItWent, whyThis } from "./practiceWords.ts";

const step = (title: string, reason: "foundation" | "target" | "weak spot" | "check" | "follow-up") => ({
  title,
  reason,
});

test("practice for one skill says what comes before it and why", () => {
  const target = step("N도", "target");
  assert.equal(
    whyThis([step("Linking", "foundation"), target], true),
    "Linking comes first, because this builds on it.",
  );
  assert.equal(
    whyThis([step("Linking", "foundation"), step("Tense consonants", "check"), target], true),
    "Linking and Tense consonants come first, because this builds on them.",
  );
  assert.match(whyThis([target], true), /about this one\.$/);
  const many = ["a", "b", "c"].map((t) => step(t, "foundation"));
  assert.match(whyThis([...many, target], true), /^3 earlier things come first/);
});

test("practice of weak spots says why the first is first, and what follows", () => {
  const all = [step("N은/는", "weak spot"), step("N도", "follow-up"), step("N이/가", "follow-up")];
  assert.equal(
    whyThis(all, false),
    "This comes first, because you keep missing it and later patterns use it. Then N도 and N이/가.",
  );
  assert.match(whyThis([step("N은/는", "check")], false), /^You have not tried this yet/);
  // Nothing in it uses the first, so nothing is said to.
  assert.equal(
    whyThis([step("N은/는", "weak spot"), step("N도", "missed")], false),
    "This comes first, because you keep missing it. Then N도.",
  );
  assert.equal(
    whyThis([step("N도", "missed"), step("N은/는", "check")], false),
    "This comes first, because you missed something here last time. Then N은/는.",
  );
  assert.match(whyThis([step("N도", "missed")], false), /^You missed something here last time/);
});

test("a pattern gave trouble only when it was missed more than once, and more than the rest", () => {
  const row = (title: string, right: number, asked: number) => ({ title, right, asked });
  assert.equal(
    howItWent([row("N도", 3, 4), row("N은/는", 1, 4)]),
    "N은/는 gave you the most trouble. Go again while it is fresh.",
  );
  // One slip, one pattern, or two just as bad.
  assert.equal(howItWent([row("N도", 3, 4), row("N은/는", 4, 4)]), "You missed 1. Go again while it is fresh.");
  assert.equal(howItWent([row("N도", 1, 4)]), "You missed 3. Go again while it is fresh.");
  assert.equal(howItWent([row("N도", 2, 4), row("N은/는", 2, 4)]), "You missed 4. Go again while it is fresh.");
  assert.equal(howItWent([row("N도", 0, 3)]), "You missed 3. Go again while it is fresh.");
  assert.equal(howItWent([row("N도", 4, 4)]), "Nothing missed. You can move on.");
});
