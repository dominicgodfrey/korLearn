/**
 * A fill-in-the-blank once it has been answered: the sentence whole, why a
 * particle is that one, and why a word is said as it is. Nothing here needs a
 * browser, so `npm test` can run it as is.
 */
import { normalize } from "./answers.ts";
import { lettersOf } from "./hangul.ts";
import { pronounce, soundRule } from "./sounds.ts";

/** A prompt with its blank filled, taken apart around what fills it. */
export interface Filled {
  before: string;
  filled: string;
  after: string;
  /**
   * All of it, without notes such as "(topic)": what to read aloud. Empty when
   * it is not a Korean sentence: a sum (ㅇ + ㅏ = 아), a word taken apart, or a
   * line in English has nothing to say as a whole.
   */
  korean: string;
}

/**
 * A sentence in words, without its punctuation: how it is cut into tiles, and all
 * that is compared of it. SentenceWords in internal/seed cuts it the same way.
 */
export const wordsOf = (sentence: string): string[] =>
  sentence.normalize("NFC").split(/[\s.,!?]+/).filter(Boolean);

const BLANK = /_{2,}/g;
const NOTE = /\([^()]*\)/g;

/**
 * The prompt with `answer` in its blank, or null when it has no one blank. The
 * prewarm in cmd/korlearn does the same, to have the clips.
 */
export function fillIn(prompt: string, answer: string): Filled | null {
  const parts = prompt.split(BLANK);
  if (parts.length !== 2 || answer === "") return null;
  const [before, after] = parts as [string, string];
  const bare = [before, after].map((p) => p.replace(NOTE, ""));
  const rest = bare.join("");
  const isSentence = /[가-힣]/.test(rest) && !/[a-z+=→()[\]]/i.test(rest);
  const korean = isSentence ? bare.join(answer).replace(/\s+/g, " ").trim() : "";
  return { before, filled: answer, after, korean };
}

/** One particle in its two spellings: after a consonant, and after a vowel. */
const PAIRS: [consonant: string, vowel: string][] = [
  ["은", "는"],
  ["이", "가"],
  ["을", "를"],
  ["이에요", "예요"],
  ["과", "와"],
  ["으로", "로"],
];
/** Others a learner may put in the same place. */
const OTHERS = ["도", "의", "에", "에서", "만", "하고"];

/** The ones 도 stands in for. */
const REPLACED_BY_DO = PAIRS.slice(0, 3).flat();

/** The digits as they are said before a particle. Not 0, which is 십, 백 or 천 by its place. */
const DIGITS = ["", "일", "이", "삼", "사", "오", "육", "칠", "팔", "구"];

/**
 * Why the blank takes this spelling of its particle and not the other: "사람
 * ends in a consonant (ㅁ), so 이에요." Null when the answer does not hang on
 * the sound before it, when that sound cannot be told from the page, and when
 * something other than the particle is what went wrong.
 *
 * `typed` is the wrong answer, or empty when there was none. For another
 * particle altogether, which one this is comes first. Where 도 was wanted that
 * is the whole of it.
 */
export function particleReason(prompt: string, accepted: string[], typed: string): string | null {
  const answer = normalize(accepted[0] ?? "");
  const got = normalize(typed);
  if (answer === "도") {
    // Only where the sentence says that it is "too": in 아무도 it is not.
    if (!/\((also|too)\)/i.test(prompt) || !REPLACED_BY_DO.includes(got)) return null;
    const pair = PAIRS.find((p) => p.includes(got))!;
    return `${TOO}${pair.join("/")}.`;
  }
  const pair = PAIRS.find((p) => p.includes(answer));
  // Where both spellings are right there is nothing to explain.
  if (!pair || pair.every((p) => accepted.some((a) => normalize(a) === p))) return null;
  const other = got !== "" && !pair.includes(got);
  if (other && ![...PAIRS.flat(), ...OTHERS].includes(got)) return null;
  // Where another particle is right as well, naming the pair alone would deny it.
  if (other && accepted.length > 1) return `This blank takes ${accepted.join(" or ")}.`;

  const word = /[\p{L}\p{N}]+$/u.exec(prompt.split(BLANK)[0] ?? "")?.[0] ?? "";
  const last = word.at(-1) ?? "";
  const digit = DIGITS[Number(last)] ?? "";
  const sound = lettersOf(digit || last);
  // A letter by itself, or one that is not Korean, is not read here.
  if (!sound?.onset || !sound.vowel) return null;

  const { final } = sound;
  const rieul = final === "ㄹ" && pair[1] === "로";
  // A sentence written against the rule has a reason of its own.
  if (answer !== pair[final && !rieul ? 0 : 1]) return null;
  const what = !final ? "a vowel" : rieul ? "ㄹ" : `a consonant (${final})`;
  const why = digit
    ? `${last} is read ${digit}, which ends in ${what}, so ${answer}.`
    : `${word} ends in ${what}, so ${answer}.`;
  return other ? `This blank takes ${pair.join("/")}. ${why}` : why;
}

/** A prompt as it is shown. A lesson's file tells listening questions apart by a number, which says nothing here. */
export const asAsked = (prompt: string) => prompt.replace(/^Listen #\d+:/, "Listen:");

/** "단어 is said [___]": asks for a word as it sounds. */
const SOUND_ASKED = /^([가-힣 ]+) is said \[_+\]/;

/**
 * Why a word is said as it is, after a miss on a question that asks for the
 * sound: "The final ㄴ moves over to the next syllable." Null when it is not
 * such a question, when the lesson and the rules do not say the same, and when
 * a letter the rule has nothing to do with is what went wrong.
 */
export function soundReason(prompt: string, accepted: string[], typed: string): string | null {
  const word = SOUND_ASKED.exec(prompt)?.[1] ?? "";
  const answer = normalize(accepted[0] ?? "");
  if (word === "" || pronounce(word) !== answer) return null;
  const got = normalize(typed);
  const [t, a, w] = [got, answer, word].map((text) => [...text].map(lettersOf));
  const elsewhere =
    got.length === answer.length &&
    a!.some((letters, i) =>
      (["onset", "vowel", "final"] as const).some(
        (part) => t![i]?.[part] !== letters?.[part] && w![i]?.[part] === letters?.[part],
      ),
    );
  return elsewhere ? null : soundRule(word);
}

const TOO = "도 means \u201ctoo\u201d and replaces ";
/** What a word ends in once it is in a sentence, longest first, to get at the noun. */
const ENDS = [...PAIRS.flat(), "도"].sort((a, b) => b.length - a.length);
const nounOf = (word: string) => {
  const end = ENDS.find((e) => word.length > e.length && word.endsWith(e));
  return end ? word.slice(0, -end.length) : word;
};

/** Words that answer a question before the sentence does. */
const YES_NO = ["네", "아니요"];

/** More than this is a list to study, not a hint to glance at. */
const MOST_RULES = 2;

/**
 * What to know to put a sentence right, word by word: which rule each wrong word
 * broke, or which word is not there. Two at most, the first ones first. Empty
 * where it is only letters that are off, or nothing certain can be said.
 */
export function sentenceReasons(typed: string, answer: string): string[] {
  const [got, want] = [wordsOf(typed), wordsOf(answer)];
  if (want.length < 2) return [];
  // 중국이에요 for 중국 사람이에요: all that is missing is the noun in between.
  for (const [i, word] of want.entries()) {
    const noun = nounOf(word);
    if (noun.length > 1 && noun !== word && got.join("") === want.map((w, j) => (j === i ? w.slice(noun.length) : w)).join("")) {
      return [`${noun} is missing.`];
    }
  }
  const reasons = pairUp(got, want).flatMap(([was, word], i, pairs) => {
    if (was === word) return [];
    if (YES_NO.includes(word)) return [`Start with ${word}.`];
    if (word === "") return [`Leave out ${was}.`];
    if (was === "") return [`${word} is missing.`];
    const noun = nounOf(word);
    const end = word.slice(noun.length);
    const other = was.startsWith(noun) ? was.slice(noun.length) : null;
    if (other !== null && end === "도") {
      const pair = PAIRS.slice(0, 3).find((p) => p.some((x) => other === x || other === `${x}도`));
      if (pair) return [`${TOO}${pair.join("/")}.`];
    }
    const next = pairs[i + 1]?.[1] ?? "";
    if (["이", "가"].includes(end) && /^아(니에|녜)요$/.test(next) && /^(이에|예)요$/.test(other ?? "")) {
      return [`${next} takes 이/가 before it, not 이에요/예요.`];
    }
    const pair = PAIRS.find((p) => p.includes(end));
    if (pair && other !== null && other !== end && pair.includes(other)) {
      return particleReason(`${noun}___`, [end], other) ?? [];
    }
    const [short, long] = [nounOf(was), noun].sort((a, b) => a.length - b.length) as [string, string];
    if (long === `${short}어`) return [`${short} is the country, and ${long} is the language.`];
    return [];
  });
  return [...new Set(reasons)].slice(0, MOST_RULES);
}

/** Lines up the words of two sentences: the same ones, then those that look alike. "" stands for none. */
function pairUp(got: string[], want: string[]): [was: string, word: string][] {
  const swap = (a: string, b: string) => {
    if (a === b) return 0;
    let [head, tail] = [0, 0];
    const most = Math.min(a.length, b.length);
    while (head < most && a[head] === b[head]) head++;
    while (tail < most - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
    // Unlike each other they still cost less than one word gone and one too many.
    return head + tail >= Math.max(a.length, b.length) / 2 ? 0.5 : 1.75;
  };
  const best = Array.from({ length: got.length + 1 }, () => new Array<[number, [string, string][]]>());
  for (let i = 0; i <= got.length; i++) {
    for (let j = 0; j <= want.length; j++) {
      const ways: [number, [string, string][]][] = [];
      const step = (from: [number, [string, string][]], cost: number, pair: [string, string]) =>
        ways.push([from[0] + cost, [...from[1], pair]]);
      if (i > 0 && j > 0) step(best[i - 1]![j - 1]!, swap(got[i - 1]!, want[j - 1]!), [got[i - 1]!, want[j - 1]!]);
      if (i > 0) step(best[i - 1]![j]!, 1, [got[i - 1]!, ""]);
      if (j > 0) step(best[i]![j - 1]!, 1, ["", want[j - 1]!]);
      best[i]!.push(ways.length ? ways.reduce((a, b) => (b[0] < a[0] ? b : a)) : [0, []]);
    }
  }
  return best[got.length]![want.length]![1];
}
