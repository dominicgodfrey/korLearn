import assert from "node:assert/strict";
import { test } from "node:test";

import type { Finding, Skill, SkillStatus } from "./api";
import { chainOf, factText, gaps, rowText, statusText, triesText } from "./skillUi.ts";

const skill = (id: string, requires: string[] = [], over: Partial<Skill["mastery"]> = {}): Skill => ({
  id, requires, kind: "grammar", title: id, summary: "", source: "", chapterId: 1, position: 1,
  book: "Integrated Korean Beginning 1", lessonNo: 1, items: 1,
  mastery: { skill: id, mastery: 0.5, evidence: 0, attempts: 0, misses: 0, status: "untested", lastAt: null, unmended: false, ...over },
});
const weak = { status: "weak" as SkillStatus, attempts: 6, misses: 4 };
const root = (s: Skill, explains: string[] = []): Finding => ({ kind: "root", skill: s.mastery, explains, score: 1 });
const map = (skills: Skill[], diagnosis: Finding[] = []) => ({ skills, diagnosis });
const ids = (list: Skill[]) => list.map((s) => s.id);

test("tries are counts, never percentages", () => {
  assert.equal(triesText({ attempts: 6, misses: 4 }), "missed 4 of 6");
  assert.equal(triesText({ attempts: 8, misses: 0 }), "8 of 8 right");
  assert.equal(triesText({ attempts: 0, misses: 0 }), "not tried yet");
});

test("a fact says how many later patterns use the skill, when any do", () => {
  const a = skill("a", [], weak);
  assert.equal(factText(a, map([a])), "Missed 4 of 6.");
  assert.equal(factText(a, map([a, skill("b", ["a"])])), "Missed 4 of 6. 1 later pattern uses it.");
  assert.equal(factText(a, map([a, skill("b", ["a"]), skill("c", ["a"]), skill("d", ["b"])])), "Missed 4 of 6. 2 later patterns use it.");
});

test("the one to start with says why it comes before the ones going worse", () => {
  const vowels = { ...skill("vowels", [], { status: "shaky", attempts: 8, misses: 2 }), title: "Basic vowels" };
  const y = { ...skill("y", ["vowels"], weak), title: "Y-vowels: ㅑ ㅕ ㅛ ㅠ" };
  const both = map([vowels, y], [root(vowels, ["y"])]);
  assert.equal(rowText(vowels, both), "Getting there, start here");
  assert.equal(rowText(y, both), "Needs work");
  assert.equal(factText(vowels, both), "Missed 2 of 8. It comes first because you need it for Y-vowels.");
  assert.equal(factText(y, both), "Missed 4 of 6.");
  const w = skill("w", ["vowels"], weak);
  assert.equal(
    factText(vowels, map([vowels, y, w], [root(vowels, ["y", "w"])])),
    "Missed 2 of 8. It comes first because you need it for Y-vowels and 1 more.",
  );
  // Weak in itself, with nothing resting on it that is: the count says enough.
  assert.equal(rowText(y, map([y], [root(y)])), "Needs work");
});

test("too little to go on is not called untried", () => {
  const now = new Date().toISOString();
  assert.equal(statusText({ status: "untested", attempts: 0, lastAt: null }), "Not tried yet");
  assert.equal(statusText({ status: "untested", attempts: 1, lastAt: now }), "Just started");
  assert.equal(statusText({ status: "untested", attempts: 9, lastAt: "2020-01-01T00:00:00Z" }), "Not practiced lately");
  assert.equal(statusText({ status: "weak", attempts: 9, lastAt: now }), "Needs work");
});

test("gaps are the root causes, in the diagnosis's order, without the guesses", () => {
  const a = skill("a", [], weak);
  const b = skill("b", [], weak);
  const probe: Finding = { ...root(skill("c")), kind: "probe" };
  assert.deepEqual(ids(gaps({ skills: [a, b, skill("c")], diagnosis: [root(b), probe, root(a), root(skill("gone"))] })), ["b", "a"]);
});

test("a miss not yet put right is a gap too, in its place, and where to start on itself", () => {
  const bad = skill("bad", [], weak);
  const slip = skill("slip", [], { status: "solid", attempts: 9, misses: 1, unmended: true });
  const missed: Finding = { ...root(slip), kind: "missed" };
  const map = { skills: [slip, bad], diagnosis: [root(bad), missed] };
  assert.deepEqual(ids(gaps(map)), ["bad", "slip"]);
  assert.equal(chainOf(slip, map).start, "slip");
  assert.equal(factText(slip, map), "Missed 1 of 9.");
});

test("a gap's chain starts at the gap, with what is in trouble first", () => {
  const base = skill("base");
  const gap = skill("gap", ["base"], weak);
  const fine = skill("fine", ["gap"]);
  const bad = skill("bad", ["gap"], weak);
  const chain = chainOf(gap, { skills: [base, gap, fine, bad], diagnosis: [root(gap, ["bad"])] });
  assert.deepEqual([ids(chain.restsOn), chain.start, ids(chain.usedIn)], [["base"], "gap", ["bad", "fine"]]);
});

test("a symptom's chain starts at its cause, however far down that is", () => {
  const deep = skill("deep", [], weak);
  const mid = skill("mid", ["deep"]);
  const top = skill("top", ["mid"], weak);
  const map = { skills: [deep, mid, top], diagnosis: [root(deep, ["top"])] };
  assert.deepEqual([ids(chainOf(top, map).restsOn), chainOf(top, map).start], [["deep", "mid"], "deep"]);
  assert.equal(chainOf(mid, map).start, null);
});
