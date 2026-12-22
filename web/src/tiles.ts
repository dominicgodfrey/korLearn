/**
 * Cutting a word into syllable tiles to be put back together: the step between
 * picking a word and typing it. Every tile is a whole syllable, so what is
 * asked is how the word is spelled, not where the keys are.
 */

import { acceptedForms, bareGloss, normalize } from "./answers.ts";
import { lettersOf } from "./hangul.ts";

/** Longer than this and the tiles are a jigsaw, not a word. */
const MOST_SYLLABLES = 8;
const MOST_EXTRAS = 4;

/** Text as its tiles spell it: they carry no spaces. */
export const unspaced = (text: string) => normalize(text).replace(/\s/g, "");

/**
 * The form of an entry that is built, or null when it is not one to build. One
 * syllable is not: it is a single tile, and finding it is picking again.
 */
export function buildForm(korean: string): string | null {
  const form = acceptedForms(korean)
    .filter((f) => !/[/()~]/.test(f))
    .map(normalize)[0];
  if (!form || !/^[가-힣 ]+$/.test(form)) return null;
  const syllables = unspaced(form).length;
  return syllables > 1 && syllables <= MOST_SYLLABLES ? form : null;
}

/** How alike two syllables are: the letters they share, place by place. */
function alike(a: string, b: string): number {
  const [x, y] = [lettersOf(a), lettersOf(b)];
  if (!x || !y) return 0;
  return Number(x.onset === y.onset) + Number(x.vowel === y.vowel) + Number(x.final === y.final);
}

/** Whether `word` can be spelled with these tiles, each used once. */
function spells(tiles: readonly string[], word: string): boolean {
  const left = [...tiles];
  return [...word].every((s) => {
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
 * The tiles for a word: its own syllables and two to four that do not belong,
 * in the order given by `shuffle`. The others come from `lexicon`, which must
 * already be scoped to what has been taught. The ones that look most like the
 * word's own are chosen, because telling 학 from 한 is the point.
 *
 * No tile is let in that would spell something else that is also right, in the
 * same number of syllables: another form of the entry, or another word for the
 * same thing.
 */
export function tilesFor(
  word: Word,
  form: string,
  lexicon: readonly Word[],
  shuffle: <T>(items: readonly T[]) => T[],
): string[] {
  const own = [...unspaced(form)];
  const glosses = new Set(word.english.map(bareGloss));
  const alsoRight = [word, ...lexicon.filter((w) => w.english.some((g) => glosses.has(bareGloss(g))))]
    .flatMap((w) => [...acceptedForms(w.korean), ...(w.accept ?? [])].map(unspaced))
    .filter((f) => f.length === own.length && !spells(own, f));

  const taught = new Set(lexicon.flatMap((w) => [...w.korean].filter((c) => /[가-힣]/.test(c))));
  own.forEach((s) => taught.delete(s));
  const others = shuffle([...taught]);
  const extras: string[] = [];
  const want = Math.min(MOST_EXTRAS, Math.max(2, own.length));
  // Each syllable in turn gets its nearest look-alike, so that no part of the
  // word is given away by having none.
  for (let i = 0; i < own.length * want && extras.length < want; i++) {
    const best = others
      .filter((s) => !extras.includes(s))
      .filter((s) => !alsoRight.some((f) => spells([...own, ...extras, s], f)))
      .reduce<string | null>(
        (a, b) => (a !== null && alike(a, own[i % own.length]!) >= alike(b, own[i % own.length]!) ? a : b),
        null,
      );
    if (best === null) break;
    extras.push(best);
  }
  return shuffle([...own, ...extras]);
}
