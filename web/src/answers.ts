/**
 * Comparing typed Korean with what a lesson accepts, and deciding what part of
 * a written label is read aloud. No imports, so `npm test` can run it as is.
 */

import { lettersOf } from "./hangul.ts";

/**
 * Normalize a typed answer before comparing it.
 *
 * Unicode NFC first and always: Hangul has composed and decomposed forms that
 * look identical and compare unequal, and a Korean IME does not always agree
 * with a seed file about which to emit. Then the differences that are not
 * mistakes — surrounding space, doubled space, trailing punctuation the prompt
 * did not ask for, brackets copied from a pronunciation, a capital letter.
 */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    // Phones and pasted text curl what a keyboard types straight.
    .replace(/[\u2018\u2019]/g, "'")
    // Invisible marks that come along with pasted text.
    .replace(/[\u200b-\u200f\u2060\ufeff]/g, "")
    // Full-width letters, digits and signs, as some Korean keyboards send them.
    .replace(/[\uff01-\uff5e]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .trim()
    .replace(/^\[(.*)\]$/u, "$1")
    .replace(/\s+/g, " ")
    // Between two forms or in a list, spacing is not a mistake.
    .replace(/ ?\/ ?/g, "/")
    .replace(/ ?, ?/g, ", ")
    .trim()
    .replace(/[.!?,﹒。．！？，]+$/u, "")
    .trim()
    .toLowerCase();
}

/** Whether a typed answer matches any accepted answer. */
export function isCorrect(typed: string, accepted: string[]): boolean {
  const got = normalize(typed);
  return got !== "" && accepted.some((a) => normalize(a) === got);
}

/**
 * The words of a model answer that is a list of them, as "오이, 여우", or null
 * for one that is written out.
 */
export function listed(reference: string): string[] | null {
  if (/[.?!]/.test(reference)) return null;
  const words = reference.split(",").map(normalize).filter(Boolean);
  return words.length > 1 ? words : null;
}

/** Whether a question asks for words and nothing else, as "Which words mean...?" does. */
export const wantsWords = (reference: string): boolean =>
  listed(reference)?.every((word) => /^[가-힣]+( [가-힣]+)*$/.test(word)) ?? false;

/**
 * Whether an answer about a passage is the model answer itself, so that nobody
 * has to judge it. A list is the same list in any order, with commas or only
 * spaces between its words. Anything else is for the grader, or for whoever
 * wrote it.
 */
export function isReference(typed: string, reference: string): boolean {
  if (isCorrect(typed, [reference])) return true;
  const words = listed(reference);
  if (!words) return false;
  // Words with a space inside are only parted at the commas.
  const got = typed.split(words.some((w) => w.includes(" ")) ? /[,，、]/ : /[\s,，、·]+/);
  const same = (list: string[]) => list.map(normalize).filter(Boolean).sort().join("\n");
  return same(got) === same(words);
}

/** Whether there is nothing to check: spaces and full stops are not an answer. */
export function isBlank(typed: string): boolean {
  return normalize(typed) === "";
}

/**
 * Whether a question is answered in Korean, going by what it accepts. A few
 * lessons ask for a sound ("k, t or p") or for an explanation in English, and
 * those must stay typeable; an English note in parentheses does not count.
 */
export function wantsHangul(accepted: string[]): boolean {
  const text = accepted.join(" ").replace(/\([^()]*\)/g, "");
  const count = (letters: RegExp) => text.match(letters)?.length ?? 0;
  return count(/[ㄱ-ㅣ가-힣]/g) > count(/[a-z]/gi);
}

/**
 * The forms a typed Korean answer may take, the written one first.
 *
 * Dictionary entries are written in shorthand. "은/는" lists alternatives, and
 * either one is right. The slash joins only the parts around it, so
 * "주다/드리다" inside "갖다 주다/드리다" swaps the last word and leaves the
 * first, and 어/아 swaps one syllable wherever it stands. A part in
 * parentheses is optional: "눈(이) 오다" is 눈이 오다 or 눈 오다. A leading ~
 * marks an ending and never has to be typed.
 */
export function acceptedForms(korean: string): string[] {
  const entry = korean.replace(/\s*\/\s*/g, "/").replace(/\s+/g, " ").trim();
  let forms = [entry];
  // Two whole phrases, as in "안녕히 가세요/안녕히 계세요", rather than two
  // endings to one phrase.
  const sides = entry.split("/");
  if (sides.length > 1 && sides.every((s) => s.includes(" "))) forms = sides;
  if (/어\/아/.test(korean)) {
    forms = forms.flatMap((f) => [f.replace(/어\/아/g, "어"), f.replace(/어\/아/g, "아")]);
  }
  forms = forms.flatMap((f) =>
    f.split(" ").reduce<string[]>(
      (heads, word) =>
        word.split("/").filter(Boolean).flatMap((w) => heads.map((h) => (h ? `${h} ${w}` : w))),
      [""],
    ),
  );
  // One of the alternatives, its (으) still written as shown.
  const shorthand = forms.flatMap((f) => [f, f.replace(/^~/, "")]);
  // The 으 of an ending carries the final consonant after it: ~(으)ㄹ is ~을.
  forms = forms.map((f) =>
    f.replace(/\(으\)([ㄴㄹㅁㅂ])/g, (_, c: string) => `(${EU_WITH_FINAL[c]}|${c})`),
  );
  forms = forms.flatMap((f) => {
    const m = /\((.)\|(.)\)/.exec(f);
    return m ? [f.replace(m[0], m[1]!), f.replace(m[0], m[2]!)] : [f];
  });
  forms = forms.flatMap((f) => [
    f.replace(/\(([^()]*)\)/g, "$1"),
    f.replace(/\([^()]*\)/g, "").replace(/\s+/g, " ").trim(),
  ]);
  forms = forms.flatMap((f) => [f, f.replace(/^~/, "")]);
  // Copied as it is shown, with or without its ~, is right too.
  return [...new Set([korean, entry, entry.replace(/^~/, ""), ...forms, ...shorthand].filter(Boolean))];
}

const EU_WITH_FINAL: Record<string, string> = { ㄴ: "은", ㄹ: "을", ㅁ: "음", ㅂ: "읍" };

/** A figure as it is said before a counter like 학년: 12 is 십이. One past the thousands is left. */
function inWords(figure: string): string {
  if (figure.length > 4) return figure;
  const said = [...figure].map((d, i) => {
    const place = ["", "십", "백", "천"][figure.length - 1 - i] ?? "";
    if (d === "0") return "";
    return (d === "1" && place ? "" : " 일이삼사오육칠팔구"[Number(d)]!) + place;
  });
  return said.join("") || "영";
}

/** What an answer says, however it is spaced, with figures in words and its parts in one order. */
const inSubstance = (text: string) =>
  normalize(text)
    .replace(/\d+/g, inWords)
    .replace(/\s/g, "")
    .split(/[/,]/)
    .sort()
    .join("/");

/**
 * The answer as it is shown: the way the lesson writes it, then only what is
 * another word for it, as 예 is for 네. `accepted` holds more than that, which is
 * there to be compared with: what the shorthand of an entry stands for, the same
 * thing written another way (일 학년 for 1학년), or with a word added to it.
 */
export function shownAnswer(accepted: readonly string[]): string {
  const [first = "", ...rest] = accepted;
  const told = new Set(acceptedForms(first).map(inSubstance));
  const others = rest.filter((a) => {
    const same =
      told.has(inSubstance(a)) || normalize(a).startsWith(`${normalize(first)} `) || isBareVowelOf(first, a);
    told.add(inSubstance(a));
    return !same;
  });
  return [first, ...others].join(" / ");
}

/** Whether `text` is the vowel of a syllable that says no more than its vowel: ㅏ for 아. */
function isBareVowelOf(syllable: string, text: string): boolean {
  const letters = lettersOf(syllable);
  return syllable.length === 1 && letters?.onset === "ㅇ" && !letters.final && letters.vowel === text;
}

/** A gloss without its parenthesised hint: "yes (polite)" is "yes". */
export function bareGloss(gloss: string): string {
  return normalize(gloss.replace(/\([^()]*\)/g, " "));
}

interface Glossed {
  korean: string;
  english: string[];
}

/**
 * The wrong options a multiple-choice question about `word` may offer: first
 * glosses from `lexicon`, which must already be scoped to what has been
 * taught, because a distractor from a later chapter teaches that chapter.
 *
 * Nothing that would also be right gets in. That is every sense of the same
 * Korean ("tooth" when 이 is being asked as "two"), and any gloss that says
 * the same thing with a different hint ("yes (polite)" beside "yes"). Repeats
 * are merged too: two identical options make a question unanswerable.
 */
export function wrongOptions(word: Glossed, lexicon: readonly Glossed[]): string[] {
  const right = new Set(word.english.map(bareGloss));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const other of lexicon) {
    const option = other.english[0] ?? "";
    const key = bareGloss(option);
    if (key === "" || other.korean === word.korean || right.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(option);
  }
  return out;
}

const SYLLABLE = /[가-힣]/;

/**
 * What to read aloud for a label that is shown with notes in it. "한국어
 * [한구거]" is one word and how it sounds, so only the word is spoken; a label
 * that is nothing but a pronunciation, like "[으막]", is read as it says, and
 * forms with a slash between them, 은/는, one after the other. Empty when there
 * is nothing to pronounce, as in the sum "ㅇ + ㅏ = 아".
 */
export function spokenText(label: string): string {
  if (label.includes("+") || label.includes("=")) return "";
  const spoken = label
    .replace(/\[.*?\]|\(.*?\)/g, "")
    .replace(/\s*\/\s*/g, ", ")
    .replace(/\s+/g, " ")
    .replace(/ ,/g, ",")
    .trim();
  if (SYLLABLE.test(spoken)) return spoken;
  const inside = label.replace(/^[[(\s]+|[\])\s]+$/g, "");
  return SYLLABLE.test(inside) ? inside : "";
}

/**
 * What to read aloud as the answer to a question: the first of what is accepted
 * that has a sound, so 네 where 예 is right too, and 와 for the letter ㅘ. All of
 * them are shown, as "네 / 예", but that is not a phrase to say.
 */
export function spokenAnswer(accepted: readonly string[]): string {
  return accepted.map(spokenText).find(Boolean) ?? "";
}

/**
 * What to read aloud of a model answer. One explained in English, as "[한구거]:
 * the final ㄱ links to the next vowel.", is read for its Korean alone.
 */
export function spokenReference(reference: string): string {
  if (!/[a-z]/i.test(reference.replace(/\(.*?\)/g, ""))) return spokenText(reference);
  return (reference.match(/[가-힣]+/g) ?? []).join(", ");
}

/**
 * A passage as it is read aloud: a dialogue without the names in front of its
 * lines, which say who is speaking and are not themselves said.
 */
export function spokenPassage(korean: string): string {
  return korean.replace(/^[가-힣]+:[ \t]*/gm, "");
}
