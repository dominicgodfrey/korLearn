/**
 * Shaping a pattern's explanation for reading. No imports, so `npm test` can
 * run it as is.
 */

/** Abbreviations whose full stop does not end a sentence. */
const SHORT = /(?:^|[\s(])(?:Mr|Ms|Mrs|Dr|vs|etc|cf|e\.g|i\.e)\.$/;

/**
 * An explanation sentence by sentence, nothing left out: one long paragraph is
 * a wall on a phone, and each sentence of these says one thing to know.
 */
export function sentences(text: string): string[] {
  const out: string[] = [];
  for (const piece of text.trim().split(/(?<=[.?!]['"”’)]?)\s+(?=[^a-z\s])|\n+/)) {
    const last = out.at(-1);
    if (last !== undefined && SHORT.test(last)) out[out.length - 1] = `${last} ${piece}`;
    else if (piece) out.push(piece);
  }
  return out;
}

/**
 * Quotation marks and apostrophes curled the way print has them. Lessons are
 * written with straight ones, which is what a keyboard types.
 */
export const curled = (text: string): string =>
  text.replace(/(^|[\s([/—])'/g, "$1‘").replace(/'/g, "’");

/**
 * A pattern's title, taken apart: the Korean it is about, the words that
 * introduce it, and the meaning after it. "Y-vowels: ㅑ ㅕ ㅛ ㅠ" and
 * "N도 'also'" have two parts, and "Reading Hangul aloud" is only words.
 */
export function patternParts(title: string): { name: string; korean: string; meaning: string } {
  const [, name = "", korean = "", meaning = ""] =
    /^(?:([^:]+): )?(.+?)(?: ([‘'].+[’']))?$/.exec(title) ?? [];
  return isKorean(korean) ? { name, korean, meaning } : { name: title, korean: "", meaning: "" };
}

/** Hangul with no English in it, though a pattern has its N, V and A. */
function isKorean(text: string): boolean {
  return /[ㄱ-ㅣ가-힣]/.test(text) && !/[a-z]{2}/i.test(text);
}
