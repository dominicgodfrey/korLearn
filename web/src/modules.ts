import type { ChapterCounts, StudyMode } from "./api";

/**
 * The steps of a lesson, in the order it walks you down them, and what it has
 * beside them. The one list: the lesson page, Today and the finish screen all
 * read it, through stepsFor.
 *
 * The order is a recommendation, not a lock: every step can be opened at any
 * time, and finishing one is never a prerequisite for another. A step is listed
 * once it has a screen, which is why conversation is not here.
 */
export interface ModuleSpec {
  mode: StudyMode;
  /** The last part of its address, under /chapters/:id. */
  route: string;
  name: string;
  /** One short sentence, read right after the name. */
  summary: string;
  /** Whether the lesson has anything for this step. One it has nothing for is not shown. */
  requires: (counts: ChapterCounts) => boolean;
  /** It is all sound, so it cannot be run where nothing can speak Korean. */
  needsVoice?: true;
  /**
   * Where a lesson teaches the letters themselves, this comes before the words:
   * a word is asked for as blocks, so how a block is built is explained first.
   */
  beforeWords?: true;
  /** There for whoever wants it, and not one of the steps a lesson is walked down. */
  optional?: true;
}

/**
 * Whether a lesson teaches the letters themselves, as the Hangul lessons do.
 * Those are the ones with letters to tell apart by ear.
 */
export const teachesLetters = (counts: ChapterCounts) => counts.byEar > 0;

/** The steps a lesson has anything for, in its order. */
export function stepsFor(counts: ChapterCounts): ModuleSpec[] {
  const steps = MODULES.filter((m) => !m.optional && m.requires(counts));
  if (!teachesLetters(counts)) return steps;
  return [...steps.filter((m) => m.beforeWords), ...steps.filter((m) => !m.beforeWords)];
}

/** What a step is called, on its own screen as everywhere else. */
export const stepName = (mode: StudyMode): string => MODULES.find((m) => m.mode === mode)?.name ?? "";

/** What a lesson has beside its steps. */
export const extrasFor = (counts: ChapterCounts): ModuleSpec[] =>
  MODULES.filter((m) => m.optional && m.requires(counts));

export const MODULES: ModuleSpec[] = [
  {
    // Before the words, because it is what the words are made of.
    mode: "listen",
    route: "listen",
    name: "Letters by ear",
    summary: "Hear a sound and pick the letters.",
    requires: teachesLetters,
    needsVoice: true,
    beforeWords: true,
  },
  {
    mode: "vocab_learn",
    route: "learn",
    name: "Learn the words",
    summary: "Meet a few at a time, then pick, build and type them.",
    requires: (c) => c.vocab > 0,
  },
  {
    mode: "grammar",
    route: "grammar",
    name: "Patterns",
    summary: "One example of each, then your turn.",
    requires: (c) => c.grammar > 0 && c.exercises > 0,
    beforeWords: true,
  },
  {
    mode: "speak",
    route: "speak",
    name: "Listen and repeat",
    summary: "Hear it, say it from memory, then compare.",
    requires: (c) => c.vocab > 0,
    needsVoice: true,
  },
  {
    mode: "comprehension",
    route: "comprehension",
    name: "Reading",
    summary: "Read something short, then answer questions about it.",
    requires: (c) => c.passages > 0,
  },
  {
    // Not a step: it asks for every word at once, and marks nothing but what
    // you say of yourself. Good for going over words once they are learned.
    mode: "vocab_flip",
    route: "flashcards",
    name: "Flashcards",
    summary: "Flip through this lesson’s words.",
    requires: (c) => c.vocab > 0,
    optional: true,
  },
];
