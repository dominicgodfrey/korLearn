/**
 * Cutting a word into tiles to be put back together: the step between picking a
 * word and typing it. A tile is a whole syllable, so what is asked is how the
 * word is spelled and not where the keys are. Where the blocks themselves are
 * what there is to learn, or there is only one of them, it is a letter.
 */

import { acceptedForms, bareGloss, normalize } from "./answers.ts";
import { lettersOf, strokes } from "./hangul.ts";

/** Longer than this and the tiles are a jigsaw, not a word. */
const MOST_SYLLABLES = 8;
const MOST_BY_LETTER = 3;
const MOST_EXTRAS = { syllable: 4, letter: 3 };

/**
 * What the tiles of a word may not be put together to spell, in any order:
 * words with no place in a lesson, and 아니오, which reads as right for 아니요.
 */
const KEPT_OUT = [
  "자지", "보지", "씨발", "시발", "씨팔", "시팔", "니미", "병신", "좆", "좃", "좇", "씹", "존나", "지랄", "새끼",
  "씨바", "시바", "놈", "아가리", "대가리", "자위",
  "아니오",
];

export type Cut = "syllable" | "letter";

/** Text as its tiles spell it: they carry no spaces. */
export const unspaced = (text: string) => normalize(text).replace(/\s/g, "");

/**
 * The form of an entry that is built, or null when it is not one to build. One
 * syllable is built from its letters, unless it is only half of an entry, as 은
 * is of 은/는.
 */
export function buildForm(korean: string): string | null {
  const form = acceptedForms(korean)
    .filter((f) => !/[/()~]/.test(f))
    .map(normalize)[0];
  if (!form || !/^[가-힣 ]+$/.test(form)) return null;
  const syllables = unspaced(form).length;
  if (syllables === 1) return form === normalize(korean) ? form : null;
  return syllables <= MOST_SYLLABLES ? form : null;
}

/** What a form is cut into. `letters` is whether its lesson teaches the letters. */
export function cutOf(form: string, letters: boolean): Cut {
  const syllables = unspaced(form).length;
  return syllables === 1 || (letters && syllables <= MOST_BY_LETTER) ? "letter" : "syllable";
}

/** The tiles that make each block. By letter they are what is typed: 왜 is ㅇ, ㅗ, ㅐ. */
export function blocksOf(form: string, cut: Cut): string[][] {
  return [...unspaced(form)].map((s) => (cut === "letter" ? strokes(s) : [s]));
}

/** Letters easily taken for one another, by their look or their sound. */
const LOOKALIKES = ["ㅏㅓㅑㅕ", "ㅗㅜㅛㅠ", "ㅡㅣ", "ㅐㅔㅒㅖ", "ㄱㅋㄲ", "ㄴㄷㅌㄸㄹ", "ㅁㅂㅍㅃ", "ㅅㅆㅈㅊㅉ", "ㅇㅎ"];

/** How alike two tiles are. Syllables: the letters they share, place by place. */
function alike(a: string, b: string): number {
  const [x, y] = [lettersOf(a), lettersOf(b)];
  if (!x || !y) return 0;
  if (!x.onset || !x.vowel) {
    return Number(!x.vowel === !y.vowel) + Number(LOOKALIKES.some((l) => l.includes(a) && l.includes(b)));
  }
  return Number(x.onset === y.onset) + Number(x.vowel === y.vowel) + Number(x.final === y.final);
}

/** Whether these tiles, each used once, have all it takes to make those. */
function makes(tiles: readonly string[], wanted: readonly string[]): boolean {
  const left = [...tiles];
  return wanted.every((s) => {
    const at = left.indexOf(s);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  });
}

interface Word {
  korean: string;
  english: string[];
  /** Other answers that are just as right. */
  accept?: string[];
}

/**
 * The tiles for a word: its own and a few that do not belong, in the order
 * given by `shuffle`. The others come from `lexicon`, or from `letters` when it
 * is cut that way, which must already be scoped to what has been taught. The
 * ones that look most like the word's own are chosen, because telling 학 from 한
 * is the point.
 *
 * No tile is let in that would spell something else that is also right, in as
 * many tiles: another form of the entry, or another word for the same thing.
 */
export function tilesFor(
  word: Word,
  form: string,
  {
    cut,
    lexicon,
    letters,
    shuffle,
  }: {
    cut: Cut;
    lexicon: readonly Word[];
    letters: Iterable<string>;
    shuffle: <T>(items: readonly T[]) => T[];
  },
): string[] {
  const pieces = (text: string) => blocksOf(text, cut).flat();
  const own = pieces(form);
  const glosses = new Set(word.english.map(bareGloss));
  const alsoRight = [word, ...lexicon.filter((w) => w.english.some((g) => glosses.has(bareGloss(g))))]
    .flatMap((w) => [...acceptedForms(w.korean), ...(w.accept ?? [])].map(pieces))
    .filter((f) => f.length === own.length);
  const barred = [...alsoRight, ...KEPT_OUT.map(pieces)].filter((f) => f.length > 0 && !makes(own, f));

  const taught = new Set(
    cut === "letter" ? letters : lexicon.flatMap((w) => [...w.korean].filter((c) => /[가-힣]/.test(c))),
  );
  own.forEach((s) => taught.delete(s));
  const others = shuffle([...taught]);
  const extras: string[] = [];
  const want = Math.min(MOST_EXTRAS[cut], Math.max(2, own.length));
  // Each tile in turn gets its nearest look-alike, so that no part of the word
  // is given away by having none.
  for (let i = 0; i < own.length * want && extras.length < want; i++) {
    const best = others
      .filter((s) => !extras.includes(s))
      .filter((s) => !barred.some((f) => makes([...own, ...extras, s], f)))
      .reduce<string | null>(
        (a, b) => (a !== null && alike(a, own[i % own.length]!) >= alike(b, own[i % own.length]!) ? a : b),
        null,
      );
    if (best === null) break;
    extras.push(best);
  }
  return shuffle([...own, ...extras]);
}
