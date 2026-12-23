import assert from "node:assert/strict";
import { test } from "node:test";

import type { OpenRun, PracticeItem, PracticeStep, ReviewItem, SkillMastery, VocabItem } from "./api.ts";
import {
  climb,
  firstTries,
  lineProgress,
  ladderFraction,
  ladderProgress,
  met,
  nextSet,
  pack,
  pickRun,
  practiceCards,
  practiceKey,
  progressByMode,
  restoreLadder,
  restoreLine,
  restorePractice,
  reviewKey,
  reviewIds,
  turnAfter,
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
  assert.equal(restore({} as Ladder, [1]), null);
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

/** The order the words are asked in is the order they are listed in. */
const inOrder = <T>(items: readonly T[]) => items.slice();
const PLAIN: Steps = { buildable: false, typedBefore: false };
const BUILT: Steps = { buildable: true, typedBefore: false };
const KNOWN: Steps = { buildable: true, typedBefore: true };
const count = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const start = (words: number[], steps = PLAIN) => startLadder(words, () => steps, inOrder);
const restore = (saved: Parameters<typeof restoreLadder>[0], live: number[], steps = PLAIN) =>
  restoreLadder(stored(saved), live, () => steps, inOrder);

/** Answers the head of the queue, over and over. */
const climbAs = (steps: Steps, ladder: Ladder, ...correct: boolean[]) =>
  correct.reduce((l, ok) => climb(l, { correct: ok, given: ok ? "맞다" : "틀리다" }, steps), ladder);
const answers = (ladder: Ladder, ...correct: boolean[]) => climbAs(PLAIN, ladder, ...correct);
/** Gets everything in this set right. */
function throughSet(steps: Steps, ladder: Ladder): Ladder {
  let l = ladder;
  while (l.queue.length > 0) l = climbAs(steps, l, true);
  return l;
}

test("words come in even sets, in the lesson's order", () => {
  const sizes = (n: number) => {
    const out: number[] = [];
    for (let l = start(count(n)); ; l = nextSet(l, () => PLAIN, inOrder)) {
      out.push(l.queue.length);
      l = throughSet(PLAIN, l);
      if (!l.checkpoint) return out;
    }
  };
  assert.deepEqual(sizes(38), [8, 8, 8, 7, 7]);
  assert.deepEqual(sizes(12), [6, 6]);
  assert.deepEqual(sizes(9), [5, 4]);
  assert.deepEqual(sizes(3), [3]);
  assert.deepEqual(start(count(12)).later, [7, 8, 9, 10, 11, 12]);
});

test("every word is met before anything is asked, and meeting it is not an answer", () => {
  let l = start(count(3));
  assert.deepEqual(l.meet, [1, 2, 3]);
  l = met(met(l));
  assert.deepEqual([l.meet, l.answered, l.recent, ladderProgress(l)], [[3], 0, [], { done: 0, total: 3 }]);
  assert.deepEqual(start(count(3), KNOWN).meet, [], "not one that was typed right before");
});

test("a word is picked, built, then typed", () => {
  // Of the first word, while the others go right.
  const path = (steps: Steps, ...correct: boolean[]) => {
    let l = start([1, 2, 3], steps);
    return correct.map((ok) => {
      l = climbAs(steps, l, ok);
      while (l.queue.length > 0 && l.queue[0]!.word !== 1) l = climbAs(steps, l, true);
      return l.queue[0]?.stage ?? "done";
    });
  };
  assert.deepEqual(path(BUILT, true, true, true), ["tiles", "typed", "done"]);
  assert.deepEqual(path(PLAIN, true, true), ["typed", "done"], "no tiles for it");
  assert.deepEqual(path(KNOWN, true, true), ["typed", "done"], "typed before: no tiles");
  // A miss is asked again on the same rung, and a second in a row on the one under it.
  assert.deepEqual(path(BUILT, true, true, false, true), ["tiles", "typed", "typed", "done"]);
  assert.deepEqual(path(BUILT, true, true, false, false, true, true), ["tiles", "typed", "typed", "tiles", "typed", "done"]);
  assert.deepEqual(path(BUILT, false, false, true), ["mc", "mc", "tiles"]);
  assert.deepEqual(path(KNOWN, true, false, false), ["typed", "typed", "tiles"], "known, until it is missed");
  assert.deepEqual(path({ ...BUILT, easy: true }, true, false, false, true, true), ["typed", "typed", "tiles", "typed", "done"]);
  assert.equal(answers(throughSet(PLAIN, start([1])), true).answered, 2, "nothing left to answer");
});

test("a miss comes back after three others, and what went right after all of them", () => {
  const l = answers(start(count(6)), false, true);
  assert.deepEqual(l.queue.map((c) => c.word), [3, 4, 1, 5, 6, 2]);
  assert.deepEqual(answers(start([1, 2]), false).queue.map((c) => c.word), [2, 1], "or after as many as there are");
});

test("a miss at the end of a set waits behind words already learned, which count as nothing new", () => {
  const typed = (word: number) => ({ word, stage: "typed" as const });
  const at: Ladder = { ...start([4]), meet: [], queue: [typed(4)], mastered: [1, 2, 3], later: [5] };
  let l = climbAs(BUILT, at, false);
  assert.deepEqual(l.queue, [typed(1), typed(2), { ...typed(4), missed: true }]);
  assert.deepEqual([l.mastered, ladderProgress(l), ladderFraction(l)], [[3, 1, 2], { done: 3, total: 5 }, 3.75 / 5]);
  assert.deepEqual(restore(l, [1, 2, 3, 4, 5], BUILT), l);

  // Missed again after them: the next in turn, so it is not the same two each time.
  l = climbAs(BUILT, l, true, true, false);
  assert.deepEqual(l.queue, [typed(3), typed(1), { word: 4, stage: "tiles" }]);
  // One of those missed has to be typed right again, and is still counted as learned.
  l = climbAs(BUILT, l, false);
  assert.deepEqual(l.queue, [typed(1), { word: 4, stage: "tiles" }, { ...typed(3), missed: true }]);
  assert.deepEqual(ladderProgress(l), { done: 3, total: 5 });
  assert.equal(l.checkpoint, false);
  l = climbAs(BUILT, l, true, true, true, true);
  assert.deepEqual([l.queue, [...l.mastered].sort(), l.checkpoint], [[], [1, 2, 3, 4], true]);

  // One other is still to come, so one more makes two.
  assert.deepEqual(climbAs(BUILT, { ...at, queue: [typed(4), typed(9)] }, false).queue.map((c) => c.word), [9, 1, 4]);
  // Nothing else to ask at all: another look at it first.
  assert.deepEqual(climbAs(BUILT, { ...at, mastered: [] }, false).queue, [{ word: 4, stage: "tiles" }]);
});

test("a word that is said another way is asked for that way too, once it is typed", () => {
  const greeting = (typedBefore = false): Steps => ({ buildable: true, typedBefore, said: { buildable: true, typedBefore } });
  const l = climbAs(greeting(), met(start([1], greeting())), true, true, true);
  assert.deepEqual([l.queue, l.mastered], [[{ word: 1, stage: "tiles", said: true }], []]);
  assert.equal(ladderFraction(l), 7 / 8);
  assert.deepEqual(restore(l, [1], greeting()), l);
  assert.deepEqual(restore(l, [1], BUILT)!.mastered, [1], "the lesson no longer says how it is said");

  const typed = climbAs(greeting(), l, true);
  assert.deepEqual(typed.queue, [{ word: 1, stage: "typed", said: true }]);
  assert.deepEqual(climbAs(greeting(), { ...typed, mastered: [2, 3] }, false).queue.at(-1), { word: 1, stage: "typed", said: true, missed: true });
  const over = climbAs(greeting(), typed, true);
  assert.deepEqual([over.queue, over.mastered, over.recent.at(-1)?.said], [[], [1], true]);
  // Asked again between a miss and its next try, it is typed and no more.
  assert.deepEqual(climbAs(greeting(), { ...over, queue: [{ word: 1, stage: "typed" }] }, true).queue, []);
  // Going over the lesson again there are no tiles.
  assert.deepEqual(climbAs(greeting(true), start([1], greeting(true)), true, true).queue, [{ word: 1, stage: "typed", said: true }]);
});

test("a slip put right comes back once, to be typed right by itself", () => {
  const at = { ...start([1, 2]), queue: [{ word: 1, stage: "typed" as const }, { word: 2, stage: "typed" as const }] };
  let l = climb(at, { correct: false, given: "하생", fixed: true }, BUILT);
  assert.deepEqual([l.queue.at(-1), l.mastered], [{ word: 1, stage: "typed" }, []]);
  assert.deepEqual(l.recent, [{ word: 1, stage: "typed", correct: false, given: "하생", fixed: true }]);
  l = climbAs(BUILT, l, true, true);
  assert.deepEqual([l.queue, l.mastered], [[], [2, 1]]);
  // It is no miss that leads down: missed for the first time after it, the rung is the same.
  const slipped = climb(at, { correct: false, given: "하생", fixed: true }, BUILT);
  assert.deepEqual(climbAs(BUILT, slipped, true, false).queue.at(-1), { word: 1, stage: "typed", missed: true });
});

test("the bar counts meeting a word and the rungs behind it", () => {
  let l = start([1, 2], BUILT);
  const bar = () => ladderFraction(l) * 8;
  assert.equal(bar(), 0);
  assert.equal(((l = met(l)), bar()), 1);
  assert.equal(((l = met(l)), bar()), 2);
  assert.equal(((l = climbAs(BUILT, l, true)), bar()), 3);
  assert.equal(((l = climbAs(BUILT, l, true, true, true)), bar()), 6);
  assert.equal(((l = climbAs(BUILT, l, true, true)), bar()), 8);
});

test("a checkpoint is where a set ends, and nowhere else", () => {
  const ids = count(12);
  let l = answers(start(ids), ...Array<boolean>(11).fill(true), false);
  assert.equal(l.checkpoint, false, "one to go");
  l = restore(throughSet(PLAIN, l), ids)!;
  assert.equal(l.checkpoint, true);
  assert.deepEqual(ladderProgress(l), { done: 6, total: 12 });
  assert.equal(l.recent.length, 15, "with two words asked once more before the one missed");
  l = nextSet(l, () => PLAIN, inOrder);
  assert.deepEqual([l.checkpoint, l.recent, l.answered, l.meet], [false, [], 15, [7, 8, 9, 10, 11, 12]]);
  l = throughSet(PLAIN, l);
  assert.deepEqual([l.checkpoint, l.mastered.length], [false, 12], "after the last there is only the end");
});

test("the ladder follows the lesson", () => {
  const ids = count(12);
  const l = answers(start(ids), true, false, true, true, true, true, false, true);
  assert.deepEqual(restore(l, ids), l);

  // 1, 3 and 9 are gone, and 20 is new.
  const edited = restore(l, [2, 4, 5, 6, 7, 8, 10, 11, 12, 20])!;
  assert.deepEqual(edited.queue.map((c) => c.word).sort(), [2, 4, 5, 6]);
  assert.deepEqual(edited.later, [7, 8, 10, 11, 12, 20]);
  assert.ok(edited.recent.every((r) => r.word !== 1 && r.word !== 3));
  assert.equal(edited.answered, l.answered);
  assert.equal(restore(l, []), null);

  // All of this set is gone: on to the next, which is met first.
  const on = restore(l, [7, 8, 9])!;
  assert.deepEqual([on.meet, on.queue.length, on.later], [[7, 8, 9], 3, []]);

  // Waiting to be built, and it no longer can be.
  const built = climbAs(BUILT, start([1, 2], BUILT), true);
  assert.equal(built.queue.at(-1)?.stage, "tiles");
  assert.deepEqual(restore(built, [1, 2], BUILT), built);
  assert.equal(restore(built, [1, 2], PLAIN)!.queue.at(-1)?.stage, "typed");

  // Every answer a checkpoint would show is gone, so there is nothing to show.
  const paused = throughSet(PLAIN, start(ids));
  assert.equal(restore(paused, ids)!.checkpoint, true);
  assert.equal(restore(paused, [7, 8])!.checkpoint, false);
});

test("a place saved before the words came in sets still opens", () => {
  const ids = count(38);
  const old = {
    queue: [
      ...ids.slice(10).map((word) => ({ word, stage: "mc" as const })),
      ...ids.slice(4, 10).map((word) => ({ word, stage: "tiles" as const })),
      ...ids.slice(0, 2).map((word) => ({ word, stage: "typed" as const })),
    ],
    mastered: [3, 4],
    answered: 20,
    recent: [{ word: 3, stage: "typed" as const, correct: true, given: "맞다" }],
    checkpoint: true,
  };
  const l = restore(old, ids, BUILT)!;
  assert.deepEqual(ladderProgress(l), { done: 2, total: 38 });
  assert.deepEqual([l.checkpoint, l.answered], [false, 20]);
  // What was under way goes on where it was, and the rest is met in its sets.
  assert.deepEqual(l.queue.map((c) => c.word), [5, 6, 7, 8, 9, 10, 1, 2]);
  assert.deepEqual([l.meet, l.later], [[], ids.slice(10)]);
  assert.deepEqual(l.queue.at(-1), { word: 2, stage: "typed" });

  const fresh = restore({ ...old, queue: ids.map((word) => ({ word, stage: "mc" as const })), mastered: [] }, ids)!;
  assert.deepEqual([fresh.meet.length, fresh.queue.length, fresh.later.length], [8, 8, 30]);
  const over = restore({ ...old, queue: [], mastered: ids }, ids)!;
  assert.deepEqual([over.queue, over.later, over.checkpoint], [[], [], false]);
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
  // c is the second step now, and its question says so.
  assert.deepEqual(got.turns.map((t) => [t.item.step, t.item.item.itemId]), [[0, 1], [0, 2], [1, 4]]);

  assert.equal(restorePractice(saved, [[], [], []]), null);
});

test("what was missed in practice is still at the end when it is picked up", () => {
  const steps = [step("a", card(1), card(2)), step("b", card(3))];
  const saved: PracticePlace = stored({
    steps: steps.map(({ items: _, ...s }) => s),
    items: [...practiceCards(steps).map(practiceKey), "0:exercise:2:again", "1:exercise:3:again"],
    marks: [true, false, false],
  });
  const got = restorePractice(saved, [[card(1), card(2)], [card(3)]])!;
  assert.deepEqual(
    got.turns.map((t) => turnKey(practiceKey(t.item), t.again)),
    saved.items,
  );
  assert.deepEqual(got.steps.map((s) => s.items.length), [2, 1], "a question is in its step once");
  // With a's items gone, b is the only step and its question comes back with it.
  const less = restorePractice(saved, [[], [card(3)]])!;
  assert.deepEqual(less.turns.map((t) => [t.item.step, t.again]), [[0, 0], [0, 1]]);
  assert.deepEqual(less.marks, [false]);
});

test("a miss joins the end so many times, and a right answer never", () => {
  const first = { item: "a", again: 0 };
  assert.equal(turnAfter(first, true), undefined);
  assert.deepEqual(turnAfter(first, false), { item: "a", again: 1 });
  assert.deepEqual(turnAfter({ item: "a", again: 1 }, false), { item: "a", again: 2 });
  assert.equal(turnAfter({ item: "a", again: 2 }, false), undefined);
  assert.equal(turnAfter({ item: "a", again: 1 }, false, 1), undefined);
});

test("a score is of first tries, whatever came back and whatever asks nothing", () => {
  const turns = [["read", 0], ["a", 0], ["b", 0], ["a", 1], ["c", 0]].map(([item, again]) => ({ item, again: again as number }));
  assert.deepEqual(firstTries(turns, [null, false, true, true]), [
    { item: "a", right: false },
    { item: "b", right: true },
  ]);
});

test("a review comes back with the missed words still at the end", () => {
  const word = (id: number): ReviewItem => ({ word: { id } as VocabItem });
  const pattern = (id: number) => ({ exercise: card(id) }) as ReviewItem;
  const keyOf = (t: { item: ReviewItem; again: number }) => turnKey(reviewKey(t.item), t.again);
  // 5 and 6 were missed, and 5 has been asked again.
  const saved: ReviewPlace = stored({
    short: false,
    items: [5, 7, 6, "5:again", "6:again"],
    marks: [false, true, false, true],
  });
  assert.deepEqual(reviewIds(saved), { words: [5, 7, 6], exercises: [] });

  const back = restoreLine(saved, turnsOf(saved, [5, 7, 6].map(word), reviewKey), keyOf)!;
  assert.deepEqual(back.items.map(keyOf), saved.items);
  assert.deepEqual(back.marks, saved.marks);

  // 5 has left its lesson: both times it was asked go with it.
  const less = restoreLine(saved, turnsOf(saved, [7, 6].map(word), reviewKey), keyOf)!;
  assert.deepEqual(less.items.map(keyOf), [7, 6, "6:again"]);
  assert.deepEqual(less.marks, [true, false]);

  // A word and an exercise of the same id are two things.
  const mixed: ReviewPlace = stored({ short: true, items: ["exercise:5", 5, "exercise:5:again"], marks: [false, true] });
  assert.deepEqual(reviewIds(mixed), { words: [5], exercises: [5] });
  const both = restoreLine(mixed, turnsOf(mixed, [word(5), pattern(5)], reviewKey), keyOf)!;
  assert.deepEqual(both.items.map(keyOf), mixed.items);
  assert.deepEqual(reviewIds({} as ReviewPlace), { words: [], exercises: [] });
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
