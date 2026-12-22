import assert from "node:assert/strict";
import { test } from "node:test";

import { whyThis } from "./practiceWords.ts";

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
});
