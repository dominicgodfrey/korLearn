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
    return `도 means \u201ctoo\u201d and replaces ${pair.join("/")}.`;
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

/**
 * Why a word of a sentence takes its particle in that spelling, where the other
 * one was written: "학생 ends in a consonant (ㅇ), so 이에요." Null unless that is
 * all there is between the two sentences.
 */
export function twinReason(typed: string, answer: string): string | null {
  const [got, want] = [wordsOf(typed), wordsOf(answer)];
  if (want.length < 2 || got.length !== want.length) return null;
  const reasons = want.flatMap((word, i) => {
    const was = got[i]!;
    if (was === word) return [];
    for (const pair of PAIRS) {
      const own = pair.find((p) => word.endsWith(p));
      const noun = own && word.slice(0, -own.length);
      const other = pair.find((p) => p !== own)!;
      if (own && was === noun + other) return [particleReason(`${noun}___`, [own], other)];
    }
    return [null];
  });
  return reasons.length > 0 && !reasons.includes(null) ? reasons.join(" ") : null;
}
