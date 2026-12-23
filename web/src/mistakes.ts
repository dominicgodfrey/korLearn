/**
 * What is different between a wrong answer and the right one, down to the
 * letter, so a near miss can be shown as the near miss it is.
 */

import { acceptedForms, bareGloss, isCorrect, normalize } from "./answers.ts";
import { keysOf, lettersOf, strokes, withoutShift, type Letters } from "./hangul.ts";
import { sentenceReasons, wordsOf } from "./sentence.ts";
import { pronounce } from "./sounds.ts";

/**
 * What came of an answer. "unknown" is a miss nobody guessed at, "fixed" a slip
 * put right at the second go, and "spaced" a sentence right but for its spaces.
 */
export type Outcome = "right" | "spaced" | "fixed" | "wrong" | "unknown";

/** A piece of an answer, and whether the other one has it too. */
export interface Piece {
  text: string;
  same: boolean;
}

export interface Mistake {
  /** The two side by side, or null when they are too far apart to line up. */
  lined: { typed: Piece[]; answer: Piece[] } | null;
  /** Two or three words each: "ㅐ, not ㅔ". None when the marks say it better. */
  reasons: string[];
}

/** A word that has been taught, as far as it matters here. */
export interface TaughtWord {
  korean: string;
  english: string[];
  /** Other ways to write it that are just as right. */
  accept?: string[];
}

/** One syllable of each, side by side. Empty where the other has one more. */
type Pair = [typed: string, answer: string];

/** More reasons than this is a list to study, not a hint to glance at. */
const MOST_REASONS = 2;

/**
 * Lines `typed` up with the nearest accepted form, and says what is off. Null
 * when nothing is near: a different word has no letter to point at, and marking
 * all of it says nothing. If it is a word that has been taught, though, what it
 * means is the most useful thing to say, however near it is.
 *
 * `words` is what has been taught, and says that the answer is itself a word.
 */
export function explainMistake(
  typed: string,
  accepted: string[],
  words?: readonly TaughtWord[],
): Mistake | null {
  const got = normalize(typed);
  const best = nearest(got, accepted);
  if (!best) return null;
  const lined = ({ pairs }: { pairs: Pair[] }) => ({
    typed: pairs.map(([t, a]) => ({ text: t, same: t === a })),
    answer: pairs.map(([t, a]) => ({ text: a, same: t === a })),
  });

  if (/[a-z]/i.test(got) && lettersOnly(got) === "" && !accepted.some((a) => /[a-z]/i.test(a))) return { lined: null, reasons: ["Write it in Korean."] };

  const spacingOnly = bare(got) === bare(best.answer);
  // 머 for 머리 is half the word, and still plainly that word with its end left off.
  const cutShort = best.answer.length === got.length + 1 && best.answer.startsWith(got);
  const near = spacingOnly || cutShort || isNear(best.cost, best.answer);

  const meaning = words && !spacingOnly ? meaningOf(got, accepted, words) : null;
  if (meaning) {
    return { lined: near ? lined(best) : null, reasons: [`${got} means ${sentence(meaning)}`] };
  }
  if (got.includes(" ") && writtenForms(accepted).some((a) => sameWords(got, a))) {
    return { lined: null, reasons: ["The words are right, but not their order."] };
  }
  const rules = words || spacingOnly ? [] : sentenceReasons(got, best.answer);
  if (rules.length > 0) return { lined: near ? lined(best) : null, reasons: [rules.join(" ")] };
  const doubled = doubledIn(got, accepted);
  if (doubled) return { lined: near ? lined(best) : null, reasons: [howToShift(doubled)] };
  const heard = writtenForms(accepted).find((a) => soundsAs(got, a, words !== undefined));
  if (heard) {
    return {
      lined: lined(align(got, heard)),
      reasons: [`That\u2019s how it sounds. It\u2019s spelled ${sentence(heard)}`],
    };
  }
  if (!near) return null;

  const found = reasonsFor(best.pairs);
  // Whatever else is off in a sentence usually leaves a space off with it.
  const reasons = words || found.length < 2 ? found : found.filter((r) => r !== SPACING);
  return { lined: lined(best), reasons: reasons.length > MOST_REASONS ? [] : reasons.map(alone) };

  /** A pair nobody can tell apart by ear, which is worth saying when it is all there is to say. */
  function alone(reason: string): string {
    const same =
      reasons.length === 1 &&
      (ALIKE.some((v) => v.test(reason)) || (/에요$/.test(got) && /예요$/.test(best!.answer)));
    return same ? `${reason}. They sound the same.` : reason;
  }
}

const sentence = (text: string) => (/[.?!]$/.test(text) ? text : `${text}.`);

/** Vowels written apart that today's Seoul speech does not keep apart. 예요 is one word more. */
const ALIKE = ["ㅐㅔ", "ㅒㅖ", "ㅙㅚㅞ"].map((v) => new RegExp(`^[${v}], not [${v}]$`));

/** The words a text writes, in any of the forms their entries stand for. */
const written = (text: string, words: readonly TaughtWord[]) =>
  words.filter((w) => isCorrect(text, [...acceptedForms(w.korean), ...(w.accept ?? [])]));

/**
 * What another taught word means, if that is what was typed. Of two spelled the
 * same it is the one taught last. A particle has a use rather than a meaning,
 * and a word that means what was asked for would only confuse.
 */
function meaningOf(got: string, accepted: string[], words: readonly TaughtWord[]): string | null {
  const asked = new Set(
    accepted.flatMap((a) => written(a, words)).flatMap((w) => w.english.map(bareGloss)),
  );
  const others = written(got, words).filter(
    ({ english }) => !english.some((g) => /particle/.test(g) || asked.has(bareGloss(g))),
  );
  return others.at(-1)?.english[0]?.replace(/\s*\([^()]*\)/g, "").trim() || null;
}

/**
 * Whether `got` is `answer` as it is heard: 학쌩, or 일음 for 이름. An answer
 * that is written just as it is said may be the sound that was asked for, as in
 * "한국어 is said [한구거]", unless it is known to be a word.
 */
function soundsAs(got: string, answer: string, isWord: boolean): boolean {
  const sound = pronounce(answer);
  return sound !== null && (isWord || sound !== answer) && pronounce(got) === sound;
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

/** How a letter that takes Shift is typed. */
export const howToShift = (jamo: string) => `Press Shift, then ${withoutShift(jamo)}, to make ${jamo}.`;

/**
 * A letter of the answer that was typed as its plain one twice, as in 압바 for
 * 아빠: what was missing is the key for it.
 */
export function doubledIn(typed: string, accepted: string[]): string | null {
  const got = strokes(typed).join("");
  for (const answer of writtenForms(accepted)) {
    const keys = strokes(answer);
    const jamo = keys.find((k) => {
      const plain = withoutShift(k)?.repeat(2);
      return plain && got.includes(plain) && !keys.join("").includes(plain);
    });
    if (jamo) return jamo;
  }
  return null;
}

/**
 * A whole sentence as it is compared: its words, however it is punctuated. 학년
 * may stand apart from its number or not, and either is right.
 */
export const plainSentence = (text: string) =>
  wordsOf(text).join(" ").replace(/(?<![^ ])([\d일이삼사]) (?=학년)/g, "$1");

/**
 * Whether a sentence is one of those accepted. A slip in the spacing is no miss: it
 * is worth a word, and not worth calling a sentence wrong over.
 */
export function matchSentence(typed: string, accepted: string[]): "right" | "spaced" | null {
  const got = plainSentence(typed);
  const forms = accepted.map(plainSentence);
  if (got === "") return null;
  return forms.includes(got) ? "right" : forms.some((f) => bare(f) === bare(got)) ? "spaced" : null;
}

/**
 * What was written and the one accepted sentence it is held against, for a verdict.
 * A miss is set beside the nearest, by its words alone: a comma left out would be
 * marked as a mistake otherwise. `whole` has them back. "I don't know" gets the one the lesson teaches.
 */
export function heldAgainst(outcome: Outcome, typed: string, accepted: string[]) {
  const answer = outcome === "unknown" ? (accepted[0] ?? "") : closest(typed, accepted);
  if (outcome === "wrong" || outcome === "spaced") {
    return { typed: plainSentence(typed), accepted: [plainSentence(answer)], sentence: true, whole: answer };
  }
  return { typed: answer, accepted: [answer], sentence: true, whole: answer };
}

/** Whether two sentences are the same words in some order. */
const sameWords = (a: string, b: string) => wordsOf(a).sort().join(" ") === wordsOf(b).sort().join(" ");

/** Other ways to say what a lesson teaches in full: 아뇨 for 아니요, 한국인 for 한국 사람. */
const OTHER_WAYS = ["아뇨", "아녜요", "전", "예", "일어"];
const otherWay = (word: string) => /^..인(?=이|은|는|도|$)/.exec(word)?.[0] ?? OTHER_WAYS.find((w) => w === word);

/**
 * The accepted sentence that is nearest to what was written: the same words, or
 * most of the same letters. Where none is near it is the one the lesson teaches,
 * since the nearest would only be the shortest. Another way to say it counts only
 * for whoever wrote it: 저 엠마예요 lacks a 는, and is no 전 that lost its ㄴ.
 */
function closest(typed: string, all: string[]): string {
  const got = plainSentence(typed);
  const reordered = all.find((a) => sameWords(got, a));
  if (reordered) return reordered;
  const own = wordsOf(typed);
  const accepted = all.filter((a) => wordsOf(a).every((w) => own.some((o) => o.startsWith(otherWay(w) ?? ""))));
  const costs = accepted.map((a) => align(got, plainSentence(a)).cost);
  const best = costs.indexOf(Math.min(...costs));
  return (isNear(costs[best] ?? Infinity, accepted[best] ?? "") ? accepted[best] : accepted[0]) ?? "";
}

/** Whether what was written is close enough to an answer to point at what differs. */
function isNear(cost: number, answer: string): boolean {
  const size = [...bare(answer)].reduce((n, c) => n + weight(c), 0);
  return cost <= Math.max(1, Math.floor(size / 3));
}

export type Slip = "missing" | "extra" | "moved" | "spacing" | "doubled";

/**
 * What kind of slip a wrong answer is, if it is one: the finger's mistake
 * rather than the learner's. A slip is worth a second look before it is called
 * wrong, so this errs toward null.
 *
 * Exactly one thing may be off, and never one letter for another. ㅐ for ㅔ, ㄱ
 * for ㅋ or ㅂ for ㅍ under a syllable is what there is to learn, even where the
 * two keys are neighbors. A plain letter typed twice is: ㄱㄱ for ㄲ says which
 * letter was meant. A final ㅎ left out is one of those too, since it is
 * not heard, and so is half of a double final such as ㄺ.
 *
 * Without `words` (see explainMistake) a letter too few or too many is not called
 * a slip: in a grammar question the ㄴ of 예쁜 is the answer. With it, 이 for 일
 * is still not one, being another word.
 */
export function slipOf(
  typed: string,
  accepted: string[],
  words?: readonly TaughtWord[],
): Slip | null {
  const got = normalize(typed);
  const best = nearest(got, accepted);
  if (!best) return null;
  if (bare(got) === bare(best.answer)) return "spacing";
  if (words && written(got, words).length > 0) return null;
  // 학새ㅇ is every letter of 학생, in order, with one left outside.
  if (lettersOnly(got) === lettersOnly(best.answer) && digits(got) === digits(best.answer)) return "moved";
  const inPairs = (text: string) => strokes(text).map((k) => withoutShift(k)?.repeat(2) ?? k).join("");
  if (doubledIn(got, [best.answer]) && inPairs(got) === inPairs(best.answer)) return "doubled";

  const at = best.pairs.findIndex(([t, a]) => t !== a);
  const off = best.pairs.filter(([t, a]) => t !== a);
  if (off.length === 2 && movedFinal(best.pairs[at]!, best.pairs[at + 1])) return "moved";
  if (off.length !== 1) return null;

  const [t, a] = off[0]!;
  const [lt, la] = [lettersOf(t), lettersOf(a)];
  // A letter that never joined a syllable is a stray key whatever was asked.
  if (lt && a === "" && weight(t) === 1) return "extra";
  if (!lt || !la || !words) return null;
  const [part, ...more] = differing(lt, la);
  if (!part || more.length > 0) return null;
  const [was, is] = [lt[part], la[part]];
  if ((was !== "" && is !== "") || was + is === "ㅎ" || keysOf(was + is).length > 1) return null;
  return was === "" ? "missing" : "extra";
}

const lettersOnly = (text: string) => strokes(text).join("");
const digits = (text: string) => text.replace(/\D/g, "");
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

const SPACING = "check the spacing";

/** One particle, spelled for a final consonant or for none. */
const TWINS = ["은는", "는은", "을를", "를을"];

function reasonsFor(pairs: Pair[]): string[] {
  const reasons = new Set<string>();
  for (let i = 0; i < pairs.length; i++) {
    const [t, a] = pairs[i]!;
    if (t === a) continue;
    if (t === " " || a === " ") {
      reasons.add(SPACING);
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
  // Both have to differ: 여어 for 영어 leaves an ㅇ out, and moves nothing.
  if (t1 === a1 || t2 === a2) return null;
  const [lt1, la1, lt2, la2] = [lettersOf(t1), lettersOf(a1), lettersOf(t2), lettersOf(a2)];
  if (!lt1 || !la1 || !lt2 || !la2) return null;
  if (lt1.onset !== la1.onset || lt1.vowel !== la1.vowel) return null;
  if (lt2.vowel !== la2.vowel || lt2.final !== la2.final) return null;
  const under = (l: Letters) => keysOf(l.final).join("");
  if (la2.onset === "ㅇ" && under(la1) === under(lt1) + lt2.onset) return `${lt2.onset} goes in ${a1}`;
  if (lt2.onset === "ㅇ" && under(lt1) === under(la1) + la2.onset) return `${la2.onset} goes in ${a2}`;
  return null;
}
