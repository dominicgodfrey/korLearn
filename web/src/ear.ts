/**
 * Letters by ear: which part of a lesson's chart to hear before each question,
 * and how often a missed one comes back. The only imports are types and
 * hangul.ts, so `npm test` can run it as is.
 */
import type { Figure } from "./api";
import { lettersOf } from "./hangul.ts";
import type { Mark, Turn } from "./place";

/** How many times a missed sound comes back at the end of a run. */
export const MOST_AGAIN = 2;

interface Row {
  cells: { glyph: string }[];
}

/**
 * The chart to show before each question, or null where the last one still
 * holds. Twenty-one vowels at once are more than anyone hears, so a chart of
 * letters comes a few rows at a time, each right before the first question that
 * needs it. A chart that is no row of letters is shown whole, at the start.
 */
export function chartsBefore(figure: Figure | undefined, questions: string[][]): (Figure | null)[] {
  if (!figure) return questions.map(() => null);
  const whole = questions.map((_, i) => (i === 0 ? figure : null));
  if (figure.kind !== "letters") return whole;
  const { rows } = figure.data as { rows: Row[] };
  const taught = taughtBy(rows);
  const shown = new Set<number>();
  const charts = questions.map((choices) => {
    const asked = new Set(choices.flatMap((c) => [...c].flatMap(taught)));
    const now = rows.filter((row, i) => {
      if (shown.has(i) || !row.cells.some((c) => taught(c.glyph).some((l) => asked.has(l)))) return false;
      shown.add(i);
      return true;
    });
    return now.length > 0 ? { ...figure, data: { ...(figure.data as object), rows: now } } : null;
  });
  return shown.size > 0 ? charts : whole;
}

/**
 * The letters a syllable is there for. In a chart of 가 나 다 the vowel is only
 * there so that the consonant can be said, and in 아 어 오 the silent ㅇ is.
 */
function taughtBy(rows: Row[]): (syllable: string) => string[] {
  const all = rows.flatMap((r) => r.cells.map((c) => lettersOf(c.glyph)));
  const varies = (part: "onset" | "vowel") => new Set(all.map((l) => l?.[part])).size > 1;
  const parts = (["onset", "vowel"] as const).filter(varies);
  return (syllable) => {
    const letters = lettersOf(syllable);
    return letters ? parts.map((p) => letters[p]) : [];
  };
}

/** What was got wrong every time it was asked. One left out says nothing. */
export function stillMissed<T>(turns: Turn<T>[], marks: Mark[]): T[] {
  const last = new Map<T, boolean>();
  turns.forEach(({ item }, i) => {
    const mark = marks[i];
    if (mark != null) last.set(item, mark);
  });
  return [...last].filter(([, right]) => !right).map(([item]) => item);
}
