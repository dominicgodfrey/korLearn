import assert from "node:assert/strict";
import { test } from "node:test";

import type { OpenRun, PracticeItem, PracticeStep, SkillMastery, VocabItem } from "./api.ts";
import {
  climb,
  lineProgress,
  dismissCheckpoint,
  ladderFraction,
  ladderProgress,
  pack,
  pickRun,
  practiceCards,
  practiceKey,
  progressByMode,
  restoreLadder,
  restoreLine,
  restorePractice,
  reviewKey,
  reviewWords,
  turnKey,
  turnsOf,
  startLadder,
  unpack,
  type Ladder,
  type Line,
  type PracticePlace,
  type Steps,
  type ReviewPlace,
} from "./place.ts";

/** What comes back from the server is what JSON makes of what was sent. */
const stored = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const items = (...ids: number[]) => ids.map((id) => ({ id }));
const id = (item: { id: number }) => item.id;
const line = (saved: Line, ...live: number[]) => {
  const got = restoreLine(stored(saved), items(...live), id);
  return got && { ids: got.items.map(id), marks: got.marks };
};

test("a line comes back in its own order, at the same item", () => {
  assert.deepEqual(line({ items: [3, 1, 2], marks: [true] }, 1, 2, 3), {
    ids: [3, 1, 2],
    marks: [true],
  });
});

test("an item gone from the lesson leaves the line", () => {
  // 3 was answered: its mark goes with it, so the next item is still 2.
  assert.deepEqual(line({ items: [3, 1, 2, 4], marks: [false, true] }, 1, 2, 4), {
    ids: [1, 2, 4],
    marks: [true],
  });
  // 2 was the one on screen: the run goes on at the one after it.
  assert.deepEqual(line({ items: [3, 1, 2, 4], marks: [false, true] }, 1, 3, 4), {
    ids: [3, 1, 4],
    marks: [false, true],
  });
});

test("an item new to the lesson joins the end, once", () => {
  assert.deepEqual(line({ items: [2, 1], marks: [null] }, 1, 9, 2, 8), {
    ids: [2, 1, 9, 8],
    marks: [null],
  });
});

test("a line whose rest is gone is finished, and one all gone is no line", () => {
  assert.deepEqual(line({ items: [1, 2, 3], marks: [true] }, 1), { ids: [1], marks: [true] });
  assert.equal(line({ items: [1, 2], marks: [true] }), null);
});

test("a place from another version, or no place at all, is not read", () => {
  const good = pack({ items: [1], marks: [] }, { done: 0, total: 1 });
  assert.deepEqual(unpack(stored(good)), good);
  for (const bad of [null, undefined, 7, "x", {}, [], { ...good, v: good.v + 1 }, { v: good.v }]) {
    assert.equal(unpack(bad), null, JSON.stringify(bad));
  }
  // The right version around the wrong shape must start fresh, not throw.
  assert.equal(restoreLine({} as Line, items(1), id), null);
  assert.equal(restoreLadder({} as Ladder, [1], always), null);
  assert.equal(restorePractice({} as PracticePlace, []), null);
});

const run = (sessionId: number, mode: OpenRun["mode"], done: number, total: number): OpenRun => ({
  sessionId,
  mode,
  snapshot: pack({ at: done }, { done, total }),
});

test("only a run with something left is picked up", () => {
  const runs = [run(4, "grammar", 9, 9), run(7, "vocab_flip", 12, 38)];
  assert.deepEqual(pickRun(runs, "vocab_flip"), { resume: { sessionId: 7, state: { at: 12 } } });
  assert.deepEqual(pickRun(runs, "grammar"), { end: 4 });
  assert.equal(pickRun(runs, "comprehension"), null);
  assert.equal(pickRun([{ ...runs[1]!, snapshot: { v: 0 } }], "vocab_flip"), null);

  const left = progressByMode(runs);
  assert.deepEqual([...left.keys()], ["vocab_flip"]);
  assert.equal(left.get("vocab_flip")?.done, 12);
});

/** Answers the head of the queue, over and over. */
const answers = (ladder: Ladder, ...correct: boolean[]) => climbAs(PLAIN, ladder, ...correct);
const climbAs = (steps: Steps, ladder: Ladder, ...correct: boolean[]) =>
  correct.reduce((l, ok) => climb(l, { correct: ok, given: ok ? "맞다" : "틀리다" }, steps), ladder);

/** A word of one syllable, which has no tiles to build it from. */
const PLAIN: Steps = { buildable: false, typedBefore: false };
const BUILT: Steps = { buildable: true, typedBefore: false };
const KNOWN: Steps = { buildable: true, typedBefore: true };
const always = () => true;

test("a word is picked, typed, and sent back to picking when it is mistyped", () => {
  let l = answers(startLadder([1, 2]), true, false);
  assert.deepEqual(l.queue, [{ word: 1, stage: "typed" }, { word: 2, stage: "mc" }]);
  l = answers(l, false);
  assert.deepEqual(l.queue.at(-1), { word: 1, stage: "mc" });
  l = answers(l, true, true, true, true);
  assert.deepEqual(l.queue, []);
  assert.deepEqual(l.mastered, [2, 1]);
  assert.deepEqual(ladderProgress(l), { done: 2, total: 2 });
  assert.equal(answers(l, true), l, "nothing left to answer");
});

test("a word is picked, built, then typed, and a miss goes one rung down", () => {
  const path = (steps: Steps, ...correct: boolean[]) => {
    let l = startLadder([1]);
    return correct.map((ok) => (l = climbAs(steps, l, ok)).queue[0]?.stage ?? "done");
  };
  assert.deepEqual(path(BUILT, true, true, true), ["tiles", "typed", "done"]);
  assert.deepEqual(path(BUILT, true, true, false, true, true), ["tiles", "typed", "tiles", "typed", "done"]);
  assert.deepEqual(path(BUILT, true, false, false, true), ["tiles", "mc", "mc", "tiles"]);
  assert.deepEqual(path(KNOWN, true, true), ["typed", "done"], "typed before: no tiles");
  assert.deepEqual(path(KNOWN, true, false, true), ["typed", "tiles", "typed"], "until it is missed");
});

test("a slip put right moves on, and is still not a right answer", () => {
  const l = climb(
    { ...startLadder([1]), queue: [{ word: 1, stage: "typed" }] },
    { correct: false, given: "하생", fixed: true },
    BUILT,
  );
  assert.deepEqual([l.queue, l.mastered], [[], [1]]);
  assert.deepEqual(l.recent, [{ word: 1, stage: "typed", correct: false, given: "하생", fixed: true }]);
});

test("the bar counts the rungs behind a word", () => {
  let l = startLadder([1, 2]);
  const bar = () => Math.round(ladderFraction(l) * 6);
  assert.equal(bar(), 0);
  assert.equal(((l = climbAs(BUILT, l, true)), bar()), 1);
  assert.equal(((l = climbAs(BUILT, l, true, true)), bar()), 3);
  assert.equal(((l = climbAs(BUILT, l, true, true, true)), bar()), 6);
});

test("a checkpoint is a place of its own", () => {
  let l = answers(startLadder([1, 2, 3, 4, 5, 6]), ...Array<boolean>(9).fill(true));
  assert.equal(l.checkpoint, false);
  l = restoreLadder(stored(answers(l, false)), [1, 2, 3, 4, 5, 6], always)!;
  assert.equal(l.checkpoint, true);
  assert.equal(l.recent.length, 10);
  assert.deepEqual(l.recent.at(-1), { word: 4, stage: "typed", correct: false, given: "틀리다" });
  l = dismissCheckpoint(l);
  assert.deepEqual([l.checkpoint, l.recent, l.answered], [false, [], 10]);
});

test("the ladder follows the lesson", () => {
  const l = stored(answers(startLadder([1, 2, 3]), true, true, false, true));
  // 1 is mastered; 2 is to be typed, 3 is back to picking.
  assert.deepEqual(restoreLadder(l, [1, 2, 3], always), l);

  const edited = restoreLadder(l, [3, 4], always)!;
  assert.deepEqual(edited.queue, [{ word: 3, stage: "mc" }, { word: 4, stage: "mc" }]);
  assert.deepEqual(edited.mastered, []);
  assert.deepEqual(edited.recent.map((r) => r.word), [3]);
  assert.equal(edited.answered, 4);
  assert.equal(restoreLadder(l, [], always), null);

  // Waiting to be built, then cut to one syllable.
  const built = climbAs(BUILT, startLadder([1, 2]), true);
  assert.equal(built.queue.at(-1)?.stage, "tiles");
  assert.deepEqual(restoreLadder(stored(built), [1, 2], always), built);
  assert.equal(restoreLadder(built, [1, 2], () => false)!.queue.at(-1)?.stage, "typed");

  // Every answer a checkpoint would show is gone, so there is nothing to show.
  const paused = { ...l, checkpoint: true };
  assert.equal(restoreLadder(paused, [4], always)!.checkpoint, false);
});

const card = (itemId: number, prompt = `q${itemId}`): PracticeItem => ({
  itemType: "exercise",
  itemId,
  chapterId: 1,
  kind: "fill_blank",
  prompt,
  answer: ["답"],
  payload: null,
  primary: true,
  record: { attempts: 0, correct: 0, lastCorrect: null, lastAt: null },
});
const step = (skill: string, ...cards: PracticeItem[]): PracticeStep => ({
  skill,
  title: skill,
  reason: "target",
  mastery: { skill, mastery: 0.4 } as SkillMastery,
  items: cards,
});

test("a practice session keeps its plan and reads its items again", () => {
  const steps = [step("a", card(1), card(2)), step("b", card(3)), step("c", card(4))];
  const saved: PracticePlace = stored({
    steps: steps.map(({ items: _, ...s }) => s),
    items: practiceCards(steps).map(practiceKey),
    marks: [true, false],
  });
  assert.ok(!JSON.stringify(saved).includes("q1"), "wording is not saved");

  // 2 is reworded, b's only item is gone, and each skill has more to offer.
  const got = restorePractice(saved, [[card(7), card(2, "new"), card(1)], [card(8)], [card(4)]])!;
  assert.deepEqual(got.steps.map((s) => [s.skill, s.items.map((i) => i.itemId)]), [
    ["a", [1, 2]],
    ["c", [4]],
  ]);
  assert.equal(got.steps[0]!.items[1]!.prompt, "new");
  assert.equal(got.steps[0]!.mastery.mastery, 0.4, "the figure it started from");
  assert.deepEqual(got.marks, [true, false]);

  assert.equal(restorePractice(saved, [[], [], []]), null);
});

test("a review comes back with the missed words still at the end", () => {
  const word = (id: number) => ({ id }) as VocabItem;
  const idOf = (w: VocabItem) => w.id;
  // 5 and 6 were missed, and 5 has been asked again.
  const saved: ReviewPlace = stored({
    short: false,
    items: [5, 7, 6, "5:again", "6:again"],
    marks: [false, true, false, true],
  });
  assert.deepEqual(reviewWords(saved), [5, 7, 6]);

  const back = restoreLine(saved, turnsOf(saved, [5, 7, 6].map(word), idOf), reviewKey)!;
  assert.deepEqual(back.items.map(reviewKey), saved.items);
  assert.deepEqual(back.marks, saved.marks);

  // 5 has left its lesson: both times it was asked go with it.
  const less = restoreLine(saved, turnsOf(saved, [7, 6].map(word), idOf), reviewKey)!;
  assert.deepEqual(less.items.map(reviewKey), [7, 6, "6:again"]);
  assert.deepEqual(less.marks, [true, false]);
});

test("a line counts things, so one that comes back holds the count and not the end", () => {
  const at = (items: (string | number)[], ...marks: (boolean | null)[]) => {
    const { done, total } = lineProgress({ items, marks });
    return `${done} of ${total}`;
  };
  assert.equal(at([5, 6, 7]), "0 of 3");
  assert.equal(at([5, 6, 7], true), "1 of 3");
  // 6 is missed: the count stays where it was, and so does the end.
  assert.equal(at([5, 6, 7, "6:again"], true, false), "1 of 3");
  assert.equal(at([5, 6, 7, "6:again"], true, false, true), "2 of 3");
  assert.equal(at([5, 6, 7, "6:again"], true, false, true, true), "3 of 3");
  // Missed again, where it may come back twice.
  assert.equal(at([5, 6, "6:again", "6:again2"], true, false, false), "1 of 2");
  assert.equal(at([]), "0 of 0");
});

test("what came back twice is there twice when the run is picked up", () => {
  const live = [{ id: 5 }, { id: 6 }];
  const idOf = (x: { id: number }) => x.id;
  const keys = (items: (string | number)[]) =>
    turnsOf({ items, marks: [] }, live, idOf).map((t) => turnKey(t.item.id, t.again));
  assert.deepEqual(keys([5, 6]), [5, 6]);
  assert.deepEqual(keys([5, 6, "6:again", "5:again", "6:again2"]), [5, 6, "5:again", "6:again", "6:again2"]);
});
