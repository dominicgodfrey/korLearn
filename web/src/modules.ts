import type { ChapterCounts, StudyMode } from "./api";

/**
 * The steps of a lesson, in the order it walks you down them. The one list of
 * them: the lesson page, Today and the finish screen all read it.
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
}

export const MODULES: ModuleSpec[] = [
  {
    mode: "vocab_flip",
    route: "flashcards",
    name: "Flashcards",
    summary: "Flip through this lesson's words.",
    requires: (c) => c.vocab > 0,
  },
  {
    mode: "vocab_learn",
    route: "learn",
    name: "Learn the words",
    summary: "Pick what each one means, then type it.",
    requires: (c) => c.vocab > 0,
  },
  {
    mode: "grammar",
    route: "grammar",
    name: "Patterns",
    summary: "One example of each, then your turn.",
    requires: (c) => c.grammar > 0 && c.exercises > 0,
  },
  {
    mode: "comprehension",
    route: "comprehension",
    name: "Reading",
    summary: "Read a passage and answer in full sentences.",
    requires: (c) => c.passages > 0,
  },
];
