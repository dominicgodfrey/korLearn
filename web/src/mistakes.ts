/**
 * What is different between a wrong answer and the right one, down to the
 * letter, so a near miss can be shown as the near miss it is.
 */

import { isCorrect, normalize } from "./answers.ts";
import { keysOf, lettersOf, type Letters } from "./hangul.ts";

/** A piece of an answer, and whether the other one has it too. */
export interface Piece {
  text: string;
  same: boolean;
}

export interface Mistake {
  typed: Piece[];
  answer: Piece[];
  /** Two or three words each: "ㅐ, not ㅔ". None when the marks say it better. */
  reasons: string[];
}

/** One syllable of each, side by side. Empty where the other has one more. */
type Pair = [typed: string, answer: string];

/** More reasons than this is a list to study, not a hint to glance at. */
const MOST_REASONS = 2;

/**
 * Lines `typed` up with the nearest accepted form. Null when nothing is near:
 * a different word has no letter to point at, and marking all of it says
 * nothing.
 */
export function explainMistake(typed: string, accepted: string[]): Mistake | null {
  const got = normalize(typed);
  const best = nearest(got, accepted);
  if (!best) return null;

  const spacingOnly = bare(got) === bare(best.answer);
  const size = [...bare(best.answer)].reduce((n, c) => n + weight(c), 0);
  if (!spacingOnly && best.cost > Math.max(1, Math.floor(size / 3))) return null;

  const reasons = reasonsFor(best.pairs);
  return {
    typed: best.pairs.map(([t, a]) => ({ text: t, same: t === a })),
    answer: best.pairs.map(([t, a]) => ({ text: a, same: t === a })),
    reasons: reasons.length > MOST_REASONS ? [] : reasons,
  };
}

/** The accepted form closest to a wrong answer, lined up with it. */
function nearest(got: string, accepted: string[]) {
  if (got === "") return null;
  let best: { pairs: Pair[]; cost: number; answer: string } | null = null;
  for (const answer of writtenForms(accepted)) {
    const { pairs, cost } = align(got, answer);
    if (!best || cost < best.cost) best = { pairs, cost, answer };
  }
  return best && best.cost > 0 ? best : null;
}

export type Slip = "missing" | "extra" | "moved" | "spacing";

/**
 * What kind of slip a wrong answer is, if it is one: the finger's mistake
 * rather than the learner's. A slip is worth a second look before it is called
 * wrong, so this errs toward null.
 *
 * Exactly one thing may be off, and never one letter for another. ㅐ for ㅔ, ㄱ
 * for ㅋ or ㅂ for ㅍ under a syllable is what there is to learn, even where the
 * two keys are neighbors. A final ㅎ left out is one of those too, since it is
 * not heard, and so is half of a double final such as ㄺ.
 *
 * `words` is what has been taught, and says that the answer is itself a word.
 * Without it a letter too few or too many is not called a slip: in a grammar
 * question the ㄴ of 예쁜 is the answer. With it, 이 for 일 is still not one,
 * being another word.
 */
export function slipOf(
  typed: string,
  accepted: string[],
  words?: readonly string[],
): Slip | null {
  const got = normalize(typed);
  const best = nearest(got, accepted);
  if (!best) return null;
  if (bare(got) === bare(best.answer)) return "spacing";
  // 학새ㅇ is every letter of 학생, in order, with one left outside.
  if (strokes(got) === strokes(best.answer)) return "moved";

  const at = best.pairs.findIndex(([t, a]) => t !== a);
  const off = best.pairs.filter(([t, a]) => t !== a);
  if (off.length === 2 && movedFinal(best.pairs[at]!, best.pairs[at + 1])) return "moved";
  if (off.length !== 1) return null;

  const [t, a] = off[0]!;
  const [lt, la] = [lettersOf(t), lettersOf(a)];
  // A letter that never joined a syllable is a stray key whatever was asked.
  if (lt && a === "" && weight(t) === 1) return "extra";
  if (!lt || !la || !words || isCorrect(got, [...words])) return null;
  const [part, ...more] = differing(lt, la);
  if (!part || more.length > 0) return null;
  const [was, is] = [lt[part], la[part]];
  if ((was !== "" && is !== "") || was + is === "ㅎ" || keysOf(was + is).length > 1) return null;
  return was === "" ? "missing" : "extra";
}

const strokes = (text: string) =>
  [...bare(text)]
    .flatMap((c) => {
      const l = lettersOf(c);
      return l ? [l.onset, l.vowel, l.final].flatMap(keysOf) : [c];
    })
    .join("");

const bare = (text: string) => text.replace(/\s/g, "");

/** Accepted forms a person would write, without the shorthand of an entry. */
function writtenForms(accepted: string[]): string[] {
  const plain = accepted.filter((a) => !/[/()~]/.test(a));
  return (plain.length > 0 ? plain : accepted).map(normalize).filter(Boolean);
}

/** How much of an answer a character is: its letters, or a space's one. */
function weight(char: string): number {
  const l = lettersOf(char);
  if (l) return [l.onset, l.vowel, l.final].filter(Boolean).length;
  return char === " " ? 1 : 2;
}

const PARTS = ["onset", "vowel", "final"] as const;

function differing(a: Letters, b: Letters) {
  return PARTS.filter((part) => a[part] !== b[part]);
}

function swapCost(t: string, a: string): number {
  if (t === a) return 0;
  const [lt, la] = [lettersOf(t), lettersOf(a)];
  return lt && la ? differing(lt, la).length : 3;
}

/** The cheapest way to line two answers up, syllable by syllable. */
function align(typed: string, answer: string): { pairs: Pair[]; cost: number } {
  const [t, a] = [[...typed], [...answer]];
  const cost: number[][] = Array.from({ length: t.length + 1 }, () => []);
  for (let i = 0; i <= t.length; i++) {
    for (let j = 0; j <= a.length; j++) {
      cost[i]![j] =
        i === 0 && j === 0
          ? 0
          : Math.min(
              i > 0 && j > 0 ? cost[i - 1]![j - 1]! + swapCost(t[i - 1]!, a[j - 1]!) : Infinity,
              i > 0 ? cost[i - 1]![j]! + weight(t[i - 1]!) : Infinity,
              j > 0 ? cost[i]![j - 1]! + weight(a[j - 1]!) : Infinity,
            );
    }
  }
  const pairs: Pair[] = [];
  let [i, j] = [t.length, a.length];
  while (i > 0 || j > 0) {
    const here = cost[i]![j]!;
    if (i > 0 && j > 0 && here === cost[i - 1]![j - 1]! + swapCost(t[i - 1]!, a[j - 1]!)) {
      pairs.unshift([t[--i]!, a[--j]!]);
    } else if (i > 0 && here === cost[i - 1]![j]! + weight(t[i - 1]!)) {
      pairs.unshift([t[--i]!, ""]);
    } else {
      pairs.unshift(["", a[--j]!]);
    }
  }
  return { pairs, cost: cost[t.length]![a.length]! };
}

/** One particle, spelled for a final consonant or for none. */
const TWINS = ["은는", "는은", "을를", "를을"];

function reasonsFor(pairs: Pair[]): string[] {
  const reasons = new Set<string>();
  for (let i = 0; i < pairs.length; i++) {
    const [t, a] = pairs[i]!;
    if (t === a) continue;
    if (t === " " || a === " ") {
      reasons.add("check the spacing");
      continue;
    }
    const moved = movedFinal(pairs[i]!, pairs[i + 1]);
    if (moved) {
      reasons.add(moved);
      i++;
      continue;
    }
    if (t === "") reasons.add(`missing ${a}`);
    else if (a === "") reasons.add(`extra ${t}`);
    else reasons.add(swapReason(t, a, pairs.length));
  }
  reasons.delete("");
  return [...reasons];
}

function swapReason(t: string, a: string, length: number): string {
  const [lt, la] = [lettersOf(t), lettersOf(a)];
  const parts = lt && la ? differing(lt, la) : [];
  if (parts.length !== 1 || TWINS.includes(t + a)) {
    // Naming the whole of a one-syllable answer would only repeat it.
    return length === 1 ? "" : `${a}, not ${t}`;
  }
  const [was, is] = [lt![parts[0]!], la![parts[0]!]];
  if (was === "") return `missing ${is}`;
  if (is === "") return `extra ${was}`;
  return `${is}, not ${was}`;
}

/**
 * A word spelled as it sounds, or a sound written as it is spelled: 머거 for
 * 먹어. Every letter is there and one is in the wrong syllable, so that is
 * the thing to say, rather than one letter missing and another wrong.
 */
function movedFinal([t1, a1]: Pair, next: Pair | undefined): string | null {
  if (!next) return null;
  const [t2, a2] = next;
  const [lt1, la1, lt2, la2] = [lettersOf(t1), lettersOf(a1), lettersOf(t2), lettersOf(a2)];
  if (!lt1 || !la1 || !lt2 || !la2) return null;
  if (lt1.onset !== la1.onset || lt1.vowel !== la1.vowel) return null;
  if (lt2.vowel !== la2.vowel || lt2.final !== la2.final) return null;
  const under = (l: Letters) => keysOf(l.final).join("");
  if (la2.onset === "ㅇ" && under(la1) === under(lt1) + lt2.onset) return `${lt2.onset} goes in ${a1}`;
  if (lt2.onset === "ㅇ" && under(lt1) === under(la1) + la2.onset) return `${la2.onset} goes in ${a2}`;
  return null;
}
