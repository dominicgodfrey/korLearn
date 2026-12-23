/**
 * How a Korean word is said, written out in Hangul: 학생 is [학쌩]. It is for
 * telling a word spelled by ear from one that is not known, so it holds the
 * rules that always apply and gives up on what only a dictionary can say.
 */

import { keysOf, lettersOf, syllable, type Letters } from "./hangul.ts";

/** Words joined from two, where the second keeps its own start: 맛없다 is [마덥따]. */
const IRREGULAR = /맛없|멋없|값없|밟|넓적|넓죽|첫인상/;
/**
 * What may gain an ㄴ when it is joined on after a consonant: 십육 is [심뉵] and
 * 서울역 [서울력], but 번역 is [버녁]. Nothing in the spelling says which.
 */
const JOINED_ON = /^(육|역|약|잎|여름|연필)/;
/**
 * The ending after a stem in ㄴ or ㅁ is said tense, so 담다 is [담따]. After the
 * same letters it stays plain in 간다, where the ㄴ is part of the ending.
 */
const ENDING = /^(다|습니다)$/;

/** What a consonant at the end of a syllable is said as, before another or at the end. */
const CLOSED: Record<string, string> = {
  ㄲ: "ㄱ", ㅋ: "ㄱ", ㄳ: "ㄱ", ㄺ: "ㄱ",
  ㅅ: "ㄷ", ㅆ: "ㄷ", ㅈ: "ㄷ", ㅊ: "ㄷ", ㅌ: "ㄷ", ㅎ: "ㄷ",
  ㅍ: "ㅂ", ㅄ: "ㅂ", ㄿ: "ㅂ",
  ㄵ: "ㄴ", ㄶ: "ㄴ", ㄼ: "ㄹ", ㄽ: "ㄹ", ㄾ: "ㄹ", ㅀ: "ㄹ", ㄻ: "ㅁ",
};
const TENSE: Record<string, string> = { ㄱ: "ㄲ", ㄷ: "ㄸ", ㅂ: "ㅃ", ㅅ: "ㅆ", ㅈ: "ㅉ" };
const BREATHY: Record<string, string> = { ㄱ: "ㅋ", ㄷ: "ㅌ", ㅂ: "ㅍ", ㅈ: "ㅊ" };
const NASAL: Record<string, string> = { ㄱ: "ㅇ", ㄷ: "ㄴ", ㅂ: "ㅁ" };
/** After these a plain consonant is always said tense. */
const TENSES = "ㄱㄲㅋㄳㄺㄷㅅㅆㅈㅊㅌㅂㅍㅄㄿㄵㄼㄾ";

/** The text as it is said, or null where that cannot be told from its spelling. */
export const pronounce = (text: string): string | null => say(text)?.sound ?? null;

/**
 * Why a text is not said as it is spelled, in one line: "The final ㄴ moves over
 * to the next syllable." Null when it is, when that cannot be told, and when it
 * takes more than one thing to explain.
 */
export function soundRule(text: string): string | null {
  const said = say(text);
  return (said?.rules.length === 1 && said.rules[0]) || null;
}

interface Said {
  sound: string;
  /** What changed, a line for each place it did. Empty where there is no line for it. */
  rules: string[];
}

function say(text: string): Said | null {
  if (!/^[가-힣]+( [가-힣]+)*$/.test(text) || IRREGULAR.test(text)) return null;
  const words = text.split(" ").map(sayWord);
  if (!words.every((w) => w !== null)) return null;
  return { sound: words.map((w) => w.sound).join(" "), rules: words.flatMap((w) => w.rules) };
}

function sayWord(word: string): Said | null {
  const said = [...word].map((c) => ({ ...lettersOf(c)! }));
  const rules: string[] = [];
  for (let i = 0; i < said.length; i++) {
    const [a, b] = [said[i]!, said[i + 1]];
    const rest = word.slice(i + 1);
    if (a.final && JOINED_ON.test(rest)) return null;
    if ("ㄴㅁㄻ".includes(a.final || " ") && ENDING.test(rest)) return null;
    const was = [{ ...a }, b && { ...b }] as const;
    if (!meet(a, b)) return null;
    const rule = ruleOf(was, [a, b]);
    if (rule) rules.push(rule);
  }
  for (const s of said) {
    const { vowel } = s;
    // 희 is said 히, and 져 is said 저: the tongue is there already.
    if (s.vowel === "ㅢ" && s.onset !== "ㅇ") s.vowel = "ㅣ";
    if (s.vowel === "ㅕ" && "ㅈㅉㅊ".includes(s.onset)) s.vowel = "ㅓ";
    if (s.vowel !== vowel) rules.push("");
  }
  return { sound: said.map(syllable).join(""), rules };
}

type Meeting = readonly [Letters, Letters | undefined];

/** What `meet` did at one place, in words, or empty when it did nothing. */
function ruleOf([a, b]: Meeting, [nowA, nowB]: Meeting): string {
  const [final, onset] = [a.final, b?.onset ?? ""];
  const [end, start] = [nowA.final, nowB?.onset ?? ""];
  if (final === end && onset === start) return "";
  const last = keysOf(final).at(-1)!;
  const only = keysOf(final).length > 1 ? CLOSED[final]! : "";

  if (onset === "ㅇ") {
    if (last === "ㅎ") {
      const over = start === "ㅇ" ? "" : `, and the final ${start} moves over to the next syllable`;
      return `ㅎ is not said before a vowel${over}.`;
    }
    const as = start === last ? "" : `, where it becomes ${start}`;
    return `The final ${last} moves over to the next syllable${as}.`;
  }
  if ((last === "ㅎ" && "ㅋㅌㅊㅆ".includes(start || " ")) || onset === "ㅎ") {
    return `${last} and ${onset} together become ${start}.`;
  }
  const parts: string[] = [];
  if (only) parts.push(`of ${final} only ${only} is said`);
  const heard = only || final;
  if (end !== heard) {
    const where = onset && CLOSED[heard] !== end ? `before ${onset}` : "at the end of a syllable";
    parts.push(`${heard} ${where} becomes ${end}`);
  }
  if (start !== onset) parts.push(`${onset} after ${parts.length > 0 ? "it" : final} becomes ${start}`);
  const line = parts.join(", and ");
  return `${line[0]!.toUpperCase()}${line.slice(1)}.`;
}

/** Changes the end of one syllable and the start of the next as they are said together. */
function meet(a: Letters, b: Letters | undefined): boolean {
  if (a.final === "" || a.final === "ㅇ") {
    if (a.final === "ㅇ" && b?.onset === "ㄹ") b.onset = "ㄴ";
    return true;
  }
  if (!b) {
    a.final = CLOSED[a.final] ?? a.final;
    return true;
  }
  // ㅎ is never heard as itself under a syllable. It leaves its breath on what follows.
  if ("ㅎㄶㅀ".includes(a.final)) {
    const rest = { ㅎ: "", ㄶ: "ㄴ", ㅀ: "ㄹ" }[a.final]!;
    if (BREATHY[b.onset] && b.onset !== "ㅂ") {
      a.final = rest;
      b.onset = BREATHY[b.onset]!;
      return true;
    }
    if (b.onset === "ㅅ") {
      a.final = rest;
      b.onset = "ㅆ";
      return true;
    }
    if (b.onset !== "ㅇ" && b.onset !== "ㄴ") return false;
    a.final = b.onset === "ㄴ" && rest === "" ? "ㄴ" : rest;
    if (a.final === "") return true;
  }

  const under = keysOf(a.final);
  const last = under.at(-1)!;

  if (b.onset === "ㅎ") {
    // 축하 is [추카], 앉히다 [안치다]. What is not a stop leaves ㅎ as it is.
    const stop = last === "ㅈ" ? "ㅈ" : (CLOSED[last] ?? last);
    if (!BREATHY[stop]) return true;
    b.onset = stop === "ㄷ" && b.vowel === "ㅣ" ? "ㅊ" : BREATHY[stop]!;
    a.final = under.length > 1 && a.final !== "ㄲ" ? under[0]! : "";
    if (a.final === "ㅂ") return false;
    return true;
  }
  if (b.onset === "ㅇ") {
    // The last consonant moves over. ㄷ and ㅌ soften before 이: 같이 is [가치].
    a.final = under.length > 1 ? under[0]! : "";
    b.onset = under.length > 1 && last === "ㅅ" ? "ㅆ" : last;
    if ("ㅣㅕ".includes(b.vowel)) b.onset = { ㄷ: "ㅈ", ㅌ: "ㅊ" }[b.onset] ?? b.onset;
    return true;
  }

  // 읽고 is [일꼬], but 닭과 is [닥꽈].
  if (a.final === "ㄺ" && b.onset === "ㄱ") return false;
  if (TENSES.includes(a.final) && TENSE[b.onset]) b.onset = TENSE[b.onset]!;
  a.final = CLOSED[a.final] ?? a.final;
  if (b.onset === "ㄹ" && a.final !== "ㄴ" && a.final !== "ㄹ") b.onset = "ㄴ";
  if ("ㄴㅁ".includes(b.onset)) a.final = NASAL[a.final] ?? a.final;
  // ㄴ and ㄹ side by side are both said ㄹ: 연락 is [열락], 설날 [설랄].
  if (a.final + b.onset === "ㄴㄹ" || a.final + b.onset === "ㄹㄴ") a.final = b.onset = "ㄹ";
  return true;
}
