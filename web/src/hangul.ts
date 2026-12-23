/**
 * Hangul put together from its letters, and taken apart again, the way the
 * standard Korean keyboard (두벌식) does it. No imports and no browser, so
 * `npm test` can run it as is.
 *
 * Nothing is remembered between keys: the syllable before the caret is always
 * the one being written. So a letter joins it wherever the caret was put,
 * which is what someone fixing 하생 into 학생 expects to happen.
 */

const ONSETS = [..."ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"];
const VOWELS = [..."ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"];
const FINALS = ["", ..."ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"];

/** Vowels and finals that take two keys. ㄲ and ㅆ are one key, with Shift. */
const JOINED: Record<string, string> = {
  ㅗㅏ: "ㅘ", ㅗㅐ: "ㅙ", ㅗㅣ: "ㅚ", ㅜㅓ: "ㅝ", ㅜㅔ: "ㅞ", ㅜㅣ: "ㅟ", ㅡㅣ: "ㅢ",
  ㄱㅅ: "ㄳ", ㄴㅈ: "ㄵ", ㄴㅎ: "ㄶ", ㄹㄱ: "ㄺ", ㄹㅁ: "ㄻ", ㄹㅂ: "ㄼ", ㄹㅅ: "ㄽ",
  ㄹㅌ: "ㄾ", ㄹㅍ: "ㄿ", ㄹㅎ: "ㅀ", ㅂㅅ: "ㅄ",
};
const SPLIT = new Map(Object.entries(JOINED).map(([two, one]) => [one, [...two]]));

/** A letter as the keys that type it: ㄺ is ㄹ then ㄱ, ㅏ is itself. */
export function keysOf(jamo: string): string[] {
  return SPLIT.get(jamo) ?? (jamo ? [jamo] : []);
}

/** The keys that type a text, in order. What is not Hangul is passed over. */
export function strokes(text: string): string[] {
  return [...text].flatMap((c) => {
    const l = lettersOf(c);
    return l ? [l.onset, l.vowel, l.final].flatMap(keysOf) : [];
  });
}

export interface Letters {
  onset: string;
  vowel: string;
  final: string;
}

const FIRST = 0xac00;
const LAST = 0xd7a3;

/** The letters of a syllable, or of a letter on its own. Null if not Hangul. */
export function lettersOf(char: string): Letters | null {
  const code = char.charCodeAt(0);
  if (code >= FIRST && code <= LAST) {
    const n = code - FIRST;
    return {
      onset: ONSETS[Math.floor(n / 588)]!,
      vowel: VOWELS[Math.floor((n % 588) / 28)]!,
      final: FINALS[n % 28]!,
    };
  }
  if (VOWELS.includes(char)) return { onset: "", vowel: char, final: "" };
  if (ONSETS.includes(char)) return { onset: char, vowel: "", final: "" };
  if (char !== "" && FINALS.includes(char)) return { onset: "", vowel: "", final: char };
  return null;
}

export function syllable({ onset, vowel, final }: Letters): string {
  return String.fromCharCode(
    FIRST + (ONSETS.indexOf(onset) * 21 + VOWELS.indexOf(vowel)) * 28 + FINALS.indexOf(final),
  );
}

/** Replace the text from `start` to `end` with `insert`. */
export interface Edit {
  start: number;
  end: number;
  insert: string;
}

/** What typing a letter does to the text, with `start` to `end` selected. */
export function typeJamo(text: string, start: number, end: number, jamo: string): Edit {
  const joined = start > 0 ? join(text[start - 1]!, jamo) : null;
  return joined === null
    ? { start, end, insert: jamo }
    : { start: start - 1, end, insert: joined };
}

/** What keys typed one after another make: ㅇ, ㅗ, ㅐ is 왜. */
export function compose(jamo: readonly string[]): string {
  return jamo.reduce((text, j) => {
    const { start, insert } = typeJamo(text, text.length, text.length, j);
    return text.slice(0, start) + insert;
  }, "");
}

/** What `char` becomes when `jamo` is typed after it; null if they stay apart. */
function join(char: string, jamo: string): string | null {
  const last = lettersOf(char);
  if (!last) return null;
  const { onset, vowel, final } = last;

  if (VOWELS.includes(jamo)) {
    if (final) {
      if (!onset) return null;
      // A vowel cannot start a syllable, so it takes the consonant before it:
      // 학 and ㅐ are 하개, and 닭 and ㅣ are 달기.
      const keys = keysOf(final);
      const kept = keys.length > 1 ? keys[0]! : "";
      return (
        syllable({ onset, vowel, final: kept }) +
        syllable({ onset: keys[keys.length - 1]!, vowel: jamo, final: "" })
      );
    }
    if (!vowel) return syllable({ onset, vowel: jamo, final: "" });
    const both = JOINED[vowel + jamo];
    if (!both) return null;
    return onset ? syllable({ onset, vowel: both, final: "" }) : both;
  }

  if (!onset || !vowel) return null;
  const under = final ? JOINED[final + jamo] : jamo;
  // ㄸ, ㅃ and ㅉ never end a syllable.
  return under && FINALS.includes(under) ? syllable({ onset, vowel, final: under }) : null;
}

/**
 * What Backspace does at `caret`: take away the last letter typed, not the
 * whole syllable. Null when what is there is not Hangul, and the browser's own
 * Backspace is right.
 */
export function eraseJamo(text: string, caret: number): Edit | null {
  const last = caret > 0 ? lettersOf(text[caret - 1]!) : null;
  if (!last) return null;
  const { onset, vowel, final } = last;
  const at = (insert: string): Edit => ({ start: caret - 1, end: caret, insert });
  const shorter = (jamo: string) => (keysOf(jamo).length > 1 ? keysOf(jamo)[0]! : "");

  if (!onset || !vowel) return at(shorter(onset || vowel || final));
  if (final) return at(syllable({ onset, vowel, final: shorter(final) }));
  if (shorter(vowel)) return at(syllable({ onset, vowel: shorter(vowel), final: "" }));
  return at(onset);
}

/**
 * The keyboard, row by row: each key by its place (KeyboardEvent.code, which
 * is the same key whatever layout the computer is set to), then what it types
 * alone and with Shift.
 */
export const KEY_ROWS: readonly (readonly Key[])[] = [
  ["Qㅂㅃ", "Wㅈㅉ", "Eㄷㄸ", "Rㄱㄲ", "Tㅅㅆ", "Yㅛㅛ", "Uㅕㅕ", "Iㅑㅑ", "Oㅐㅒ", "Pㅔㅖ"],
  ["Aㅁㅁ", "Sㄴㄴ", "Dㅇㅇ", "Fㄹㄹ", "Gㅎㅎ", "Hㅗㅗ", "Jㅓㅓ", "Kㅏㅏ", "Lㅣㅣ"],
  ["Zㅋㅋ", "Xㅌㅌ", "Cㅊㅊ", "Vㅍㅍ", "Bㅠㅠ", "Nㅜㅜ", "Mㅡㅡ"],
].map((row) =>
  row.map(([letter, plain, shifted]) => ({
    code: `Key${letter}`,
    letter: letter!,
    plain: plain!,
    shifted: shifted!,
  })),
);

export interface Key {
  code: string;
  /** The Latin letter printed there on a US keyboard. */
  letter: string;
  plain: string;
  shifted: string;
}

/** Every letter that has a key, those with Shift too. */
export const allKeys: readonly string[] = [
  ...new Set(KEY_ROWS.flat().flatMap((k) => [k.plain, k.shifted])),
];

const SHIFTED = new Map(
  KEY_ROWS.flat().flatMap((k): [string, string][] => (k.shifted === k.plain ? [] : [[k.shifted, k.plain]])),
);

/** The letter whose key makes this one with Shift: ㄱ for ㄲ, ㅔ for ㅖ. */
export const withoutShift = (jamo: string): string | undefined => SHIFTED.get(jamo);

const KEYS = new Map(KEY_ROWS.flat().map((k) => [k.code, k]));

/** The Hangul letter at a place on the keyboard, if there is one. */
export function jamoAt(code: string, shift: boolean): string | undefined {
  const key = KEYS.get(code);
  return key && (shift ? key.shifted : key.plain);
}

/**
 * What a screen reader calls a letter by itself: its usual name in Latin letters,
 * since most voices skip a lone ㅂ in silence.
 */
const NAMES: Record<string, string> = {
  ㄱ: "giyeok", ㄴ: "nieun", ㄷ: "digeut", ㄹ: "rieul", ㅁ: "mieum", ㅂ: "bieup", ㅅ: "siot",
  ㅇ: "ieung", ㅈ: "jieut", ㅊ: "chieut", ㅋ: "kieuk", ㅌ: "tieut", ㅍ: "pieup", ㅎ: "hieut",
  ㄲ: "ssang giyeok", ㄸ: "ssang digeut", ㅃ: "ssang bieup", ㅆ: "ssang siot", ㅉ: "ssang jieut",
  ㅏ: "a", ㅑ: "ya", ㅓ: "eo", ㅕ: "yeo", ㅗ: "o", ㅛ: "yo", ㅜ: "u", ㅠ: "yu", ㅡ: "eu", ㅣ: "i",
  ㅐ: "ae", ㅒ: "yae", ㅔ: "e", ㅖ: "ye",
};

/** The name of a letter. A whole syllable has a sound of its own and needs none. */
export const letterName = (text: string): string => NAMES[text] ?? text;
