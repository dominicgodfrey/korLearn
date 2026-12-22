import type { ChapterCounts, StudyMode } from "./api";

/**
 * The modules of a chapter, in the order the guided flow chains them.
 *
 * The order is a recommendation the chapter page walks you down, not a lock:
 * every module is launchable directly at any time, and finishing one is never
 * a prerequisite for another.
 */
export interface ModuleSpec {
  mode: StudyMode;
  name: string;
  summary: string;
  /** What has to exist in the chapter for this module to have anything to do. */
  requires: (counts: ChapterCounts) => boolean;
  /**
   * Why it is unavailable, when requires() fails. Left out for a module only
   * some chapters have: the others do not list it at all.
   */
  missing?: string;
  /** It is all sound, so it cannot be run where nothing can speak Korean. */
  needsVoice?: true;
}

export const MODULES: ModuleSpec[] = [
  {
    // Before the words, because it is what the words are made of.
    mode: "listen",
    name: "Letters by ear",
    summary: "Hear a sound and pick the letters. Close pairs, side by side.",
    requires: (c) => c.byEar > 0,
    needsVoice: true,
  },
  {
    mode: "vocab_flip",
    name: "Flashcards",
    summary: "Flip through the chapter's words. You choose which side shows first.",
    requires: (c) => c.vocab > 0,
    missing: "No vocabulary yet",
  },
  {
    mode: "vocab_learn",
    name: "Learn vocabulary",
    summary: "Multiple choice until a word is answerable, then typed until it sticks.",
    requires: (c) => c.vocab > 0,
    missing: "No vocabulary yet",
  },
  {
    mode: "grammar",
    name: "Grammar",
    summary: "One worked example per pattern, then matching, then fill-in-the-blank.",
    requires: (c) => c.grammar > 0 && c.exercises > 0,
    missing: "No grammar or exercises yet",
  },
  {
    mode: "speak",
    name: "Listen and repeat",
    summary: "Hear a sentence, say it from memory, then compare yourself with the voice.",
    requires: (c) => c.vocab > 0,
    missing: "No vocabulary yet",
    needsVoice: true,
  },
  {
    mode: "comprehension",
    name: "Comprehension",
    summary: "Read a passage and answer in full Korean sentences. Graded on grammar and spelling.",
    requires: (c) => c.passages > 0,
    missing: "No passages yet",
  },
  {
    mode: "conversation",
    name: "Conversation",
    summary: "Practice back and forth, limited to what you have been taught.",
    requires: (c) => c.vocab > 0,
    missing: "No vocabulary yet",
  },
];

/** The modules a chapter lists: all of them, but for those it is not meant to have. */
export const listed = (counts: ChapterCounts) =>
  MODULES.filter((m) => m.missing !== undefined || m.requires(counts));
