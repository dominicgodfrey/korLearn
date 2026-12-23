/**
 * Where a run stands, and how it is picked up again. Only types are imported,
 * so `npm test` can run it as is.
 *
 * A place holds ids and results, never wording: what an item says is read from
 * the lesson as it is now. That keeps it to a few kilobytes, and means a typo
 * fixed since is fixed in the question you come back to.
 */
import type { OpenRun, PracticeItem, PracticeStep, SessionMode, VocabItem } from "./api";

/**
 * Raise this when the shape of any state below changes. A place saved by
 * another version is not guessed at: the run starts fresh.
 */
const VERSION = 1;

/** A place as the server keeps it, without looking inside. */
interface Snapshot<S> {
  v: number;
  /** How far along, for the lesson page. Equal once nothing is left to ask. */
  done: number;
  total: number;
  state: S;
}

export interface Progress {
  done: number;
  total: number;
}

export function pack<S>(state: S, { done, total }: Progress): Snapshot<S> {
  return { v: VERSION, done, total, state };
}

export function unpack<S>(snapshot: unknown): Snapshot<S> | null {
  const s = snapshot as Snapshot<S> | null;
  if (typeof s !== "object" || s === null || s.v !== VERSION || !s.state) return null;
  return Number.isInteger(s.done) && Number.isInteger(s.total) ? s : null;
}

/** A run that was left, with the session it goes on in. */
export interface Saved<S> {
  sessionId: number;
  state: S;
}

/**
 * What to do with the runs the server offers for one mode: pick one up, end one
 * that was answered to the last question but never closed, or neither.
 */
export function pickRun<S>(
  runs: OpenRun[],
  mode: SessionMode,
): { resume: Saved<S> } | { end: number } | null {
  const run = runs.find((r) => r.mode === mode);
  const place = unpack<S>(run?.snapshot);
  if (!run || !place) return null;
  if (place.done >= place.total) return { end: run.sessionId };
  return { resume: { sessionId: run.sessionId, state: place.state } };
}

/** How far each module of a lesson was left, for those that can be continued. */
export function progressByMode(runs: OpenRun[]): Map<SessionMode, Progress> {
  const out = new Map<SessionMode, Progress>();
  for (const run of runs) {
    const place = unpack(run.snapshot);
    if (place && place.done < place.total) out.set(run.mode, place);
  }
  return out;
}

/** Names an item in a saved run. */
export type Key = string | number;

/** How a step went: right, wrong, or null for one that asks nothing. */
export type Mark = boolean | null;

/**
 * The place in a run that goes down a list once: the list in the order it is
 * being asked, and how each step so far went. The next step is the first
 * without a mark, so there is no separate position to disagree with the marks.
 */
export interface Line {
  items: Key[];
  marks: Mark[];
}

/**
 * A saved list against the lesson as it is now. What is gone is dropped, with
 * its mark if it had one. What is new goes on the end: most often it is an old
 * question reworded, which would otherwise be silently skipped. Null when
 * nothing is left at all.
 */
export function restoreLine<T>(
  saved: Line,
  live: readonly T[],
  keyOf: (item: T) => Key,
): { items: T[]; marks: Mark[] } | null {
  if (!Array.isArray(saved.items) || !Array.isArray(saved.marks)) return null;
  const byKey = new Map(live.map((item) => [keyOf(item), item]));
  const items: T[] = [];
  const marks: Mark[] = [];
  saved.items.forEach((key, i) => {
    const item = byKey.get(key);
    if (item === undefined) return;
    byKey.delete(key);
    items.push(item);
    if (i < saved.marks.length) marks.push(saved.marks[i] ?? null);
  });
  items.push(...byKey.values());
  return items.length > 0 ? { items, marks } : null;
}

/** Which rung of the ladder a word is on: picked, built from tiles, or typed. */
export type Rung = "mc" | "tiles" | "typed";

/** What decides the rungs of one word. */
export interface Steps {
  /** Whether it can be built from tiles at all: one syllable can't. */
  buildable: boolean;
  /** Typed right in an earlier run, so it goes up without the tiles. */
  typedBefore: boolean;
}

/** One answer, kept so a checkpoint can show it back. */
export interface Answer {
  word: number;
  stage: Rung;
  correct: boolean;
  /** What was chosen, built or typed. Empty for "I don't know". */
  given: string;
  /** A slip, put right at the second go. Still not correct: see TypedAnswer. */
  fixed?: boolean;
}

/**
 * The place in Learn vocabulary, where a word comes back until it is typed
 * right. Every word is either in the queue or mastered, so together they are
 * the whole run.
 */
export interface Ladder {
  queue: { word: number; stage: Rung }[];
  mastered: number[];
  answered: number;
  /**
   * The answers since the last checkpoint. Cleared when one is dismissed, so a
   * checkpoint always shows the run you just did rather than the whole session:
   * ten rows you can actually read.
   */
  recent: Answer[];
  checkpoint: boolean;
}

const CHECKPOINT_EVERY = 10;

export function startLadder(words: number[]): Ladder {
  return {
    queue: words.map((word) => ({ word, stage: "mc" })),
    mastered: [],
    answered: 0,
    recent: [],
    checkpoint: false,
  };
}

/**
 * One rung up when it went right, null off the top, and one rung down when it
 * did not: asking again for what was just out of reach only makes a second
 * miss. Tiles are left out going up for a word typed before, which keeps a
 * second run of a lesson short, but not coming down, since then it needs them.
 */
function rungAfter(stage: Rung, passed: boolean, { buildable, typedBefore }: Steps): Rung | null {
  if (passed) {
    if (stage === "typed") return null;
    return stage === "mc" && buildable && !typedBefore ? "tiles" : "typed";
  }
  return stage === "typed" && buildable ? "tiles" : "mc";
}

/** The ladder after the word at the head of the queue is answered. */
export function climb(
  ladder: Ladder,
  { correct, given, fixed }: Pick<Answer, "correct" | "given" | "fixed">,
  steps: Steps,
): Ladder {
  const [card, ...rest] = ladder.queue;
  if (!card) return ladder;
  const { word, stage } = card;
  const answered = ladder.answered + 1;
  const next = rungAfter(stage, correct || fixed === true, steps);
  return {
    queue: next ? [...rest, { word, stage: next }] : rest,
    mastered: next ? ladder.mastered : [...ladder.mastered, word],
    answered,
    recent: [...ladder.recent, { word, stage, correct, given, ...(fixed && { fixed }) }],
    checkpoint: ladder.checkpoint || answered % CHECKPOINT_EVERY === 0,
  };
}

export function dismissCheckpoint(ladder: Ladder): Ladder {
  return { ...ladder, checkpoint: false, recent: [] };
}

export function ladderProgress(ladder: Ladder): Progress {
  return { done: ladder.mastered.length, total: ladder.mastered.length + ladder.queue.length };
}

/** What the bar draws: a word part way up counts for the rungs behind it. */
export function ladderFraction({ queue, mastered }: Ladder): number {
  const part = { mc: 0, tiles: 1 / 3, typed: 2 / 3 };
  const climbed = queue.reduce((sum, c) => sum + part[c.stage], mastered.length);
  return climbed / (queue.length + mastered.length || 1);
}

/**
 * As restoreLine: words that are gone leave, words that are new join the end.
 * A word waiting to be built that was since shortened to one syllable is typed.
 */
export function restoreLadder(
  saved: Ladder,
  live: number[],
  buildable: (word: number) => boolean,
): Ladder | null {
  if (![saved.queue, saved.mastered, saved.recent].every(Array.isArray)) return null;
  const has = new Set(live);
  const queue = saved.queue
    .filter((c) => has.has(c.word))
    .map((c) => (c.stage === "tiles" && !buildable(c.word) ? { ...c, stage: "typed" as const } : c));
  const mastered = saved.mastered.filter((w) => has.has(w));
  const recent = saved.recent.filter((r) => has.has(r.word));
  const known = new Set([...mastered, ...queue.map((c) => c.word)]);
  for (const word of live) if (!known.has(word)) queue.push({ word, stage: "mc" });
  if (queue.length + mastered.length === 0) return null;
  return {
    queue,
    mastered,
    recent,
    answered: saved.answered,
    checkpoint: saved.checkpoint && recent.length > 0,
  };
}

/** One question of a practice session, and the step it belongs to. */
export interface PracticeCard {
  step: number;
  item: PracticeItem;
}

export const practiceCards = (steps: PracticeStep[]): PracticeCard[] =>
  steps.flatMap((s, step) => s.items.map((item) => ({ step, item })));

export const practiceKey = ({ step, item }: PracticeCard): Key =>
  `${step}:${item.itemType}:${item.itemId}`;

/**
 * The place in a practice session. The plan is kept too, items aside: planned
 * again, it would be a different session, and the figures each skill started
 * from are what the end screen compares with.
 */
export interface PracticePlace extends Line {
  steps: Omit<PracticeStep, "items">[];
}

/**
 * A saved practice session with its items as they are now. `live` is what can
 * drill each saved step. Nothing new is added, since the plan chose its items,
 * and a step left with none is dropped.
 */
export function restorePractice(
  saved: PracticePlace,
  live: PracticeItem[][],
): { steps: PracticeStep[]; marks: Mark[] } | null {
  if (!Array.isArray(saved.steps) || !Array.isArray(saved.items)) return null;
  const planned = new Set(saved.items);
  const cards = live
    .flatMap((items, step) => items.map((item) => ({ step, item })))
    .filter((card) => planned.has(practiceKey(card)));
  const line = restoreLine(saved, cards, practiceKey);
  if (!line) return null;
  const steps = saved.steps
    .map((s, step) => ({ ...s, items: line.items.filter((c) => c.step === step).map((c) => c.item) }))
    .filter((s) => s.items.length > 0);
  return { steps, marks: line.marks };
}

/**
 * One question of a run in which what was missed joins the end of the line, so
 * the line grows. `again` is how many times it has come back: 0 at first.
 */
export interface Turn<T> {
  item: T;
  again: number;
}

const AGAIN = ":again";

/** 6 the first time, then "6:again" and "6:again2". */
export const turnKey = (key: Key, again: number): Key =>
  again === 0 ? key : `${key}${AGAIN}${again > 1 ? again : ""}`;

const itemOf = (key: Key): string => String(key).split(AGAIN)[0]!;

/** What a saved run of turns can ask, from what the lesson has now, for restoreLine. */
export function turnsOf<T>(saved: Line, live: readonly T[], keyOf: (item: T) => Key): Turn<T>[] {
  const keys = new Set(saved.items);
  const back = (again: number): Turn<T>[] => {
    const turns = live.filter((item) => keys.has(turnKey(keyOf(item), again)));
    return turns.length > 0 ? [...turns.map((item) => ({ item, again })), ...back(again + 1)] : [];
  };
  return [...live.map((item) => ({ item, again: 0 })), ...back(1)];
}

/**
 * How far down a line, in things rather than questions: one that is to come back
 * is not done yet, so missing something holds the count and never moves the end.
 */
export function lineProgress({ items, marks }: Line): Progress {
  const left = new Set(items.slice(marks.length).map(itemOf)).size;
  const total = new Set(items.map(itemOf)).size;
  return { done: total - left, total };
}

/** One question of a review. */
export type ReviewCard = Turn<VocabItem>;

export const reviewKey = ({ item, again }: ReviewCard): Key => turnKey(item.id, again);

/**
 * The place in a review. A word missed the first time is asked once more and no further, however that
 * goes, since tomorrow is when it is tested again.
 */
export interface ReviewPlace extends Line {
  /** Begun as "Just 5 minutes", so finishing it is the end of the sitting. */
  short: boolean;
}

/** The words a saved review asks about. */
export function reviewWords(saved: ReviewPlace): number[] {
  if (!Array.isArray(saved.items)) return [];
  return saved.items.filter((key): key is number => typeof key === "number");
}
