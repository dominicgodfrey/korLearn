/**
 * What a lesson gives to say out loud, and how saying it is recorded. The only
 * imports are types and answers.ts, so `npm test` can run it as is.
 */
import { spokenText } from "./answers.ts";
import type { GrammarPoint, VocabItem } from "./api";
import type { Mark } from "./place";

/** One thing to say. */
export interface Saying {
  itemType: "vocab" | "grammar_point";
  itemId: number;
  /** Which sentence of its item it is, from 0. */
  part: number;
  korean: string;
  english: string;
}

/** Things to say in one run: enough to be worth starting, few enough to finish. */
const FEWEST = 8;
const USUAL = 10;
/** Greetings and sentences come first, but always leave room for a word. */
const MOST_SENTENCES = 9;
const MOST_GREETINGS = 3;

/**
 * What one run says: what the lesson gives as said whole (안녕하세요, for 안녕하다),
 * the example sentence of each pattern, then words, ten things in all where the
 * lesson has them.
 *
 * Which words is a plain rule, the same every time. Never what nobody says by
 * itself: particles, endings, counters, bare numbers, entries in shorthand
 * (은/는), and words the lesson marks `notAlone` (씨). Dictionary forms (그렇다)
 * neither, unless there would be fewer than eight things without them. The rest
 * go in this order: greetings and other whole utterances, then
 * words, then single syllables; within each, the ones no sentence here already
 * uses come first, and otherwise the lesson's own order holds.
 *
 * `runs` is how many times the lesson was said before. Each run starts further
 * down the list of words, so saying it again brings others.
 */
export function sayings(points: GrammarPoint[], vocab: VocabItem[], runs = 0): Saying[] {
  const greetings = vocab.filter((v) => v.say).slice(0, MOST_GREETINGS);
  const sentences = [
    ...greetings.map(aloneSaying),
    ...points.flatMap(spokenExample).slice(0, MOST_SENTENCES - greetings.length),
  ];
  const said = sentences.map((s) => s.korean).join(" ");

  const alone = vocab.filter(
    (v) => !greetings.includes(v) && (v.say || !(v.notAlone || NEVER.has(v.pos) || /[~/()]/.test(v.korean))),
  );
  const rank = (v: VocabItem) =>
    2 * (v.korean.length === 1 ? 2 : v.say || UTTERANCES.has(v.pos) ? 0 : 1) + (said.includes(v.korean) ? 1 : 0);
  const isForm = (v: VocabItem) => !v.say && DICTIONARY.has(v.pos);
  const words = alone.filter((v) => !isForm(v)).sort((a, b) => rank(a) - rank(b));
  const forms = alone.filter(isForm);

  const room = Math.min(USUAL - sentences.length, words.length);
  const from = words.length > 0 ? (runs * room) % words.length : 0;
  const chosen = [...words.slice(from), ...words.slice(0, from)].slice(0, room);
  const short = Math.max(0, FEWEST - sentences.length - chosen.length);
  return [...sentences, ...[...chosen, ...forms.slice(0, short)].map(aloneSaying)];
}

const NEVER = new Set(["particle", "ending", "suffix", "prefix", "counter", "number"]);
const DICTIONARY = new Set(["verb", "adjective", "copula"]);
const UTTERANCES = new Set(["expression", "interjection"]);

const aloneSaying = (v: VocabItem): Saying => ({
  itemType: "vocab",
  itemId: v.id,
  part: 0,
  korean: v.say?.korean ?? v.korean,
  english: v.say?.english ?? v.english.join(", "),
});

/**
 * A pattern's example, a sentence at a time: two in a row are more than a
 * beginner can hold. They are only parted where the English parts the same way.
 * An example that is a row of syllables or a sum gives nothing to say.
 */
function spokenExample(point: GrammarPoint): Saying[] {
  if (point.exampleKorean.includes("·")) return [];
  const korean = spokenText(point.exampleKorean);
  if (!korean) return [];
  const parts = sentencesOf(korean);
  const glosses = sentencesOf(point.exampleEnglish);
  const pairs =
    parts.length === glosses.length
      ? parts.map((k, i) => [k, glosses[i]!] as const)
      : [[korean, point.exampleEnglish] as const];
  return pairs.map(([k, english], part) => ({
    itemType: "grammar_point",
    itemId: point.id,
    part,
    korean: k,
    english,
  }));
}

/** The prewarm in cmd/korlearn parts Korean the same way, to have the clips ready. */
export function sentencesOf(text: string): string[] {
  const parts = text.match(/(?:\b(?:Mrs?|Ms|Dr)\.|[^.?!])+[.?!]+/g)?.map((s) => s.trim()) ?? [];
  // Words left over after the last full stop: not a row of sentences.
  return parts.join(" ") === text.trim() ? parts : [text.trim()];
}

export const sayingKey = (s: Saying) => `${s.itemType}:${s.itemId}:${s.part}`;

/**
 * What to record once the saying at `index` is marked, or null if its item has
 * more to say. A pattern whose example is two sentences is one item, and only
 * the first answer about an item counts, so it is answered once: after the last
 * of them, and right only if they all were.
 */
export function itemResult(
  items: readonly Saying[],
  marks: readonly Mark[],
  index: number,
  got: boolean,
): boolean | null {
  const now = items[index]!;
  const same = (s: Saying) => s.itemType === now.itemType && s.itemId === now.itemId;
  if (items.slice(index + 1).some(same)) return null;
  return got && items.slice(0, index).every((s, i) => !same(s) || marks[i] !== false);
}
