/**
 * Where a run stands, and how it is picked up again. Only types are imported,
 * so `npm test` can run it as is.
 *
 * A place holds ids and results, never wording: what an item says is read from
 * the lesson as it is now. That keeps it to a few kilobytes, and means a typo
 * fixed since is fixed in the question you come back to.
 */
import type { OpenRun, PracticeItem, PracticeStep, ReviewIds, ReviewItem, SessionMode } from "./api";

/**
 * Raise this when the shape of any state below changes and what restores it can
 * no longer read the old one. A place saved by another version is not guessed
 * at: the run starts fresh.
 */
const VERSION = 1;

/**
 * A place as the server keeps it, looking at nothing inside but `by` and `n`: the
 * screen it is from, and which of that screen's places it is. Of two from the same
 * one the later is kept, whichever lands last. See saveSnapshot in Go.
 */
interface Snapshot<S> {
  v: number;
  by?: string;
  n?: number;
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

/** What decides the way up for one word. */
export interface Steps {
  /** Whether it can be built from tiles at all. */
  buildable: boolean;
  /**
   * Typed right in an earlier run, so it is not introduced again and goes up
   * without the tiles.
   */
  typedBefore: boolean;
  /**
   * Its tiles are letters, in a lesson that does not teach them. They are for
   * whoever misspells it, and going up it is typed right after it is picked.
   */
  easy?: boolean;
  /**
   * The way up for the word as it is said, 안녕하세요 for 안녕하다, which comes
   * after the word itself. Left out for a word that is said as it stands.
   */
  said?: Steps;
}

/** One answer, kept so a checkpoint can show it back. */
export interface Answer {
  word: number;
  stage: Rung;
  /** It was the word as it is said. */
  said?: true;
  correct: boolean;
  /** What was chosen, built or typed. Empty for "I don't know". */
  given: string;
  /** A slip, put right at the second go. Still not correct: see TypedAnswer. */
  fixed?: boolean;
}

/** A word waiting to be asked. */
export interface Card {
  word: number;
  stage: Rung;
  /** What is asked for is the word as it is said. See Steps. */
  said?: true;
  /** Missed the last time it was asked here, so another miss goes a rung down. */
  missed?: true;
}

/**
 * The place in Learn vocabulary. The words are learned in small sets: a set is
 * met, then asked until each of its words is typed right, and only then does
 * the next one begin. Every word is in the queue, still to come, or mastered,
 * so together they are the whole run. One that is mastered can be in the queue as
 * well, standing between a miss and its next try, and stays mastered.
 */
export interface Ladder {
  /** Words of this set not yet introduced, the one on screen first. They are in the queue too. */
  meet: number[];
  queue: Card[];
  /** Words of the sets after this one, in order. */
  later: number[];
  mastered: number[];
  answered: number;
  /** The answers in this set, for the checkpoint at the end of it. */
  recent: Answer[];
  /** A set is done and another is waiting. */
  checkpoint: boolean;
}

/** As many new words as can be kept in mind at once. Sets are evened out under this. */
const MOST_IN_A_SET = 8;
/** How many other questions come before a word that was missed is asked again. */
const AGAIN_AFTER = 3;
/**
 * The fewest, made up from words already learned. With nothing in between, the
 * answer is copied from a moment ago rather than remembered.
 */
const AT_LEAST = 2;

type Shuffle = <T>(items: readonly T[]) => T[];

const setSize = (words: number) => Math.ceil(words / Math.ceil(words / MOST_IN_A_SET));

/**
 * Words come in the lesson's order, which puts 학년 before 1학년. They are asked
 * in another, or each would give away the next.
 */
export function startLadder(
  words: readonly number[],
  stepsOf: (word: number) => Steps,
  shuffle: Shuffle,
): Ladder {
  const empty = { meet: [], queue: [], mastered: [], answered: 0, recent: [], checkpoint: false };
  return nextSet({ ...empty, later: [...words] }, stepsOf, shuffle);
}

/** Past the checkpoint, or into the first set. */
export function nextSet(ladder: Ladder, stepsOf: (word: number) => Steps, shuffle: Shuffle): Ladder {
  const { later } = ladder;
  const set = later.slice(0, later.length && setSize(later.length));
  return {
    ...ladder,
    meet: set.filter((w) => !stepsOf(w).typedBefore),
    queue: shuffle(set).map((word) => ({ word, stage: "mc" })),
    later: later.slice(set.length),
    recent: [],
    checkpoint: false,
  };
}

/** The word on screen has been introduced. Nothing was asked, so nothing is counted. */
export function met(ladder: Ladder): Ladder {
  return { ...ladder, meet: ladder.meet.slice(1) };
}

/** The next rung up, or null off the top. A word typed before, or an easy one, goes up without the tiles. */
function rungAbove(stage: Rung, { buildable, typedBefore, easy }: Steps): Rung | null {
  if (stage === "typed") return null;
  return stage === "mc" && buildable && !typedBefore && !easy ? "tiles" : "typed";
}

function rungBelow(stage: Rung, { buildable }: Steps): Rung {
  return stage === "typed" && buildable ? "tiles" : "mc";
}

/** The way up a card is on: the word's own, or that of the word as it is said. */
const wayUp = (card: Card, steps: Steps): Steps => (card.said && steps.said) ?? steps;

/** The card after a right answer, or null when there is nothing more to ask about the word. */
function cardAbove(card: Card, steps: Steps, learned: boolean): Card | null {
  const { word, said } = card;
  const up = rungAbove(card.stage, wayUp(card, steps));
  if (up) return { word, stage: up, ...(said && { said }) };
  if (said || learned || !steps.said) return null;
  // It is not introduced on its own, so it is built before it is typed, as a word is.
  return { word, stage: rungAbove("mc", steps.said)!, said: true };
}

/**
 * The ladder after the word at the head of the queue is answered.
 *
 * Right, it goes to the end for the next rung up. Missed, it comes back a few
 * questions later on the same rung, now that the answer has been seen, and only
 * a second miss in a row takes it a rung down. A slip put right comes back the
 * same way, but is no miss of that kind: it has to be typed right by itself.
 *
 * Near the end of a set there may be no few questions left to come. Then words
 * learned longest ago are typed again in between, each in its turn. They have
 * been scored already, so that counts as nothing new; one that is missed has to
 * be typed right again like any other. Where none is learned yet either, the
 * word itself is looked at another way first, on the rung below.
 */
export function climb(
  ladder: Ladder,
  { correct, given, fixed }: Pick<Answer, "correct" | "given" | "fixed">,
  steps: Steps,
): Ladder {
  const [card, ...rest] = ladder.queue;
  if (!card) return ladder;
  const { word, stage, missed } = card;
  const said = card.said && { said: card.said };
  let { mastered } = ladder;
  let queue = rest;
  if (correct) {
    const learned = mastered.includes(word);
    const up = cardAbove(card, steps, learned);
    if (up) queue = [...rest, up];
    else if (!learned) mastered = [...mastered, word];
  } else {
    const waiting = new Set([word, ...rest.map((c) => c.word)]);
    const between = mastered
      .filter((w) => !waiting.has(w))
      .slice(0, Math.max(0, AT_LEAST - rest.length));
    mastered = [...mastered.filter((w) => !between.includes(w)), ...between];
    const alone = rest.length + between.length === 0;
    const down = alone || (missed && !fixed);
    queue = [
      ...rest.slice(0, AGAIN_AFTER),
      ...between.map((w): Card => ({ word: w, stage: "typed" })),
      {
        word,
        stage: down ? rungBelow(stage, wayUp(card, steps)) : stage,
        ...said,
        ...(!down && !fixed && { missed: true }),
      },
      ...rest.slice(AGAIN_AFTER),
    ];
  }
  return {
    ...ladder,
    queue,
    mastered,
    answered: ladder.answered + 1,
    recent: [...ladder.recent, { word, stage, ...said, correct, given, ...(fixed && { fixed }) }],
    checkpoint: queue.length === 0 && ladder.later.length > 0,
  };
}

/** The words of this set still to be learned, as they wait to be asked. */
const unlearned = ({ queue, mastered }: Ladder) => queue.filter((c) => !mastered.includes(c.word));

export function ladderProgress(ladder: Ladder): Progress {
  const done = ladder.mastered.length;
  return { done, total: done + unlearned(ladder).length + ladder.later.length };
}

/** What the bar draws: a word part way up counts for what is behind it, having been met too. */
export function ladderFraction(ladder: Ladder): number {
  const part = { mc: 1 / 4, tiles: 2 / 4, typed: 3 / 4 };
  const climbed = unlearned(ladder).reduce(
    (sum, c) => sum + (ladder.meet.includes(c.word) ? 0 : c.said ? 7 / 8 : part[c.stage]),
    ladder.mastered.length,
  );
  return climbed / (ladderProgress(ladder).total || 1);
}

/** A place, or one saved before the words came in sets: every word in one queue. */
type SavedLadder = Omit<Ladder, "meet" | "later"> & Partial<Pick<Ladder, "meet" | "later">>;

/**
 * As restoreLine: words that are gone leave, words that are new join the end.
 * A word waiting to be built that no longer can be is typed, and one waiting only
 * for how it is said, which the lesson no longer gives, is learned.
 */
export function restoreLadder(
  saved: SavedLadder,
  live: readonly number[],
  stepsOf: (word: number) => Steps,
  shuffle: Shuffle,
): Ladder | null {
  if (![saved.queue, saved.mastered, saved.recent].every(Array.isArray)) return null;
  const has = new Set(live);
  const stepsFor = (c: Card) => (c.said ? stepsOf(c.word).said : stepsOf(c.word));
  const there = saved.queue.filter((c) => has.has(c.word));
  const mastered = [...saved.mastered.filter((w) => has.has(w)), ...there.filter((c) => !stepsFor(c)).map((c) => c.word)];
  let queue = there
    .filter(stepsFor)
    .map((c) => (c.stage === "tiles" && !stepsFor(c)!.buildable ? { ...c, stage: "typed" as const } : c));
  let meet = saved.meet?.filter((w) => has.has(w)) ?? [];
  let later = saved.later?.filter((w) => has.has(w)) ?? [];
  if (!saved.later) {
    // The words already under way are the set to go on with, as many as one
    // holds. The rest begin again, being met first.
    const begun = [...queue].sort((a, b) => Number(a.stage === "mc") - Number(b.stage === "mc"));
    queue = begun.slice(0, begun.length && setSize(begun.length));
    later = live.filter((w) => begun.some((c) => c.word === w) && !queue.some((c) => c.word === w));
    meet = queue.filter((c) => c.stage === "mc" && !stepsOf(c.word).typedBefore).map((c) => c.word);
  }
  const known = new Set([...mastered, ...later, ...queue.map((c) => c.word)]);
  later.push(...live.filter((w) => !known.has(w)));
  if (queue.length + later.length + mastered.length === 0) return null;

  const recent = saved.later ? saved.recent.filter((r) => has.has(r.word)) : [];
  const place = { meet, queue, later, mastered, recent, answered: saved.answered, checkpoint: false };
  if (queue.length > 0 || later.length === 0) return place;
  return saved.checkpoint && recent.length > 0
    ? { ...place, checkpoint: true }
    : nextSet(place, stepsOf, shuffle);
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
): { steps: PracticeStep[]; turns: Turn<PracticeCard>[]; marks: Mark[] } | null {
  if (!Array.isArray(saved.steps) || !Array.isArray(saved.items)) return null;
  const planned = new Set(saved.items);
  const cards = live
    .flatMap((items, step) => items.map((item) => ({ step, item })))
    .filter((card) => planned.has(practiceKey(card)));
  const line = restoreLine(saved, turnsOf(saved, cards, practiceKey), (t) => turnKey(practiceKey(t.item), t.again));
  if (!line) return null;
  const first = line.items.filter((t) => t.again === 0).map((t) => t.item);
  const kept = saved.steps.map((_, step) => step).filter((step) => first.some((c) => c.step === step));
  return {
    steps: kept.map((step) => ({
      ...saved.steps[step]!,
      items: first.filter((c) => c.step === step).map((c) => c.item),
    })),
    // A step is known by its place among them, which one dropped has moved.
    turns: line.items.map((t) => ({ ...t, item: { ...t.item, step: kept.indexOf(t.item.step) } })),
    marks: line.marks,
  };
}

/**
 * One question of a run in which what was missed joins the end of the line, so
 * the line grows. `again` is how many times it has come back: 0 at first.
 */
export interface Turn<T> {
  item: T;
  again: number;
}

/** How many times a missed question comes back at the end of its run. */
export const MOST_AGAIN = 2;

/**
 * The turn a question gets once it has been answered: none when it was right, or
 * has come back `most` times already. The first try is what is scored, and the
 * rest is for learning it.
 */
export function turnAfter<T>({ item, again }: Turn<T>, correct: boolean, most = MOST_AGAIN): Turn<T> | undefined {
  return correct || again >= most ? undefined : { item, again: again + 1 };
}

/** How each thing went the first time it was asked, less those that ask nothing. */
export function firstTries<T>(turns: readonly Turn<T>[], marks: readonly Mark[]): { item: T; right: boolean }[] {
  return turns.flatMap(({ item, again }, i) => {
    const mark = marks[i];
    return again > 0 || mark == null ? [] : [{ item, right: mark }];
  });
}

const AGAIN = ":again";

/** 6 the first time, then "6:again" and "6:again2". */
export const turnKey = (key: Key, again: number): Key =>
  again === 0 ? key : `${key}${AGAIN}${again > 1 ? again : ""}`;

const itemOf = (key: Key): string => String(key).split(AGAIN)[0]!;

/** What a saved run of turns can ask, from what the lesson has now, for restoreLine. */
export function turnsOf<T>(saved: Line | undefined, live: readonly T[], keyOf: (item: T) => Key): Turn<T>[] {
  const keys = new Set(saved?.items);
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

/** A word goes by its id alone, as it did when a review was only of words. */
export const reviewKey = ({ word, exercise }: ReviewItem): Key =>
  word ? word.id : `${EXERCISE}${exercise.itemId}`;

const EXERCISE = "exercise:";

/**
 * The place in a review. What is missed the first time is asked once more and no
 * further, however that goes, since tomorrow is when it is tested again.
 */
export interface ReviewPlace extends Line {
  /** Begun as "Just 5 minutes", so finishing it is the end of the sitting. */
  short: boolean;
}

/** What a saved review asks about. */
export function reviewIds(saved: ReviewPlace): ReviewIds {
  const keys = Array.isArray(saved.items) ? [...new Set(saved.items.map(itemOf))] : [];
  const [exercises, words] = [true, false].map((of) => keys.filter((k) => k.startsWith(EXERCISE) === of));
  return { words: words!.map(Number), exercises: exercises!.map((k) => Number(k.slice(EXERCISE.length))) };
}
