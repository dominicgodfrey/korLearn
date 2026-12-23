/**
 * How a Korean word is said, written out in Hangul: 학생 is [학쌩]. It is for
 * telling a word spelled by ear from one that is not known, so it holds the
 * rules that always apply and gives up on what only a dictionary can say.
 */

import { keysOf, lettersOf, syllable, type Letters } from "./hangul.ts";

/**
 * Words joined from two, where the second keeps its own start or gains an ㄴ:
 * 맛없다 is [마덥따] and 십육 is [심뉵]. Nothing in the spelling says so.
 */
const IRREGULAR = /맛없|멋없|값없|밟|넓적|넓죽|십육|꽃잎|깻잎|나뭇잎|색연필|첫인상|한여름/;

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
export function pronounce(text: string): string | null {
  if (!/^[가-힣]+( [가-힣]+)*$/.test(text) || IRREGULAR.test(text)) return null;
  const words = text.split(" ").map(pronounceWord);
  return words.includes(null) ? null : words.join(" ");
}

function pronounceWord(word: string): string | null {
  const said = [...word].map((c) => ({ ...lettersOf(c)! }));
  for (let i = 0; i < said.length; i++) {
    if (!meet(said[i]!, said[i + 1])) return null;
  }
  for (const s of said) {
    // 희 is said 히, and 져 is said 저: the tongue is there already.
    if (s.vowel === "ㅢ" && s.onset !== "ㅇ") s.vowel = "ㅣ";
    if (s.vowel === "ㅕ" && "ㅈㅉㅊ".includes(s.onset)) s.vowel = "ㅓ";
  }
  return said.map(syllable).join("");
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
