/**
 * What a lesson is called, what is left to do in it, and what comes after it.
 * Today, the lesson page and the finish screen of a run all ask here, so they
 * can never send you to different places. Only types and the list of steps are
 * imported, so `npm test` can run it as is.
 */
import type { Chapter, StudyMode } from "./api";
import { stepsFor, type ModuleSpec } from "./modules.ts";

/** One step of one lesson. */
export interface Step {
  lesson: Chapter;
  spec: ModuleSpec;
}

export const stepPath = ({ lesson, spec }: Step) => `/chapters/${lesson.id}/${spec.route}`;

/** The steps a lesson has anything for. */
export const stepsOf = (lesson: Chapter): ModuleSpec[] => stepsFor(lesson.counts);

/** Whether a step can be run here: one that is all sound needs a Korean voice. */
export const canRun = (spec: ModuleSpec, voice: boolean) => voice || !spec.needsVoice;

const progressOn = (lesson: Chapter, mode: StudyMode) =>
  lesson.progress.find((p) => p.mode === mode);

export const isDone = (lesson: Chapter, mode: StudyMode) =>
  (progressOn(lesson, mode)?.sessions ?? 0) > 0;

/**
 * The step to take next in a lesson: the first one still to do after the one
 * finished last, and only then any passed over before it. Someone who went
 * straight to the patterns is not sent back to the words first. One that cannot
 * be run without a voice is passed over where there is none, so whoever asks has
 * to say.
 */
export function stepLeft(lesson: Chapter, voice: boolean): Step | null {
  const steps = stepsOf(lesson);
  const ended = steps.map((m) => progressOn(lesson, m.mode)?.lastEndedAt ?? "");
  const latest = ended.reduce((a, b) => (b > a ? b : a), "");
  const from = latest === "" ? 0 : ended.lastIndexOf(latest) + 1;
  const spec = [...steps.slice(from), ...steps.slice(0, from)].find(
    (m) => canRun(m, voice) && !isDone(lesson, m.mode),
  );
  return spec ? { lesson, spec } : null;
}

/** Where you are: a lesson, and the step of it just finished, if one was. */
export interface Here {
  lessonId: number;
  mode?: StudyMode;
}

/**
 * What to do next: the next step of the lesson you are in, or of the first
 * lesson after it with a step to do. Without a lesson yet, the first one.
 *
 * It never looks back. Being in a lesson says that you know the ones before it,
 * so someone who can read Hangul and began later is not sent to the alphabet.
 * Null when nothing is left.
 */
export function upNext(lessons: Chapter[], here: Here | null, voice = true): Step | null {
  const at = here ? Math.max(lessons.findIndex((l) => l.id === here.lessonId), 0) : 0;
  for (const lesson of lessons.slice(at)) {
    const step = stepLeft(
      lesson.id === here?.lessonId ? finish(lesson, here.mode) : lesson,
      voice,
    );
    if (step) return step;
  }
  return null;
}

/**
 * The furthest lesson reached: the last one with a step finished, or the one
 * studied last when that is further on. The first, for someone who has not begun.
 */
export function furthest(lessons: Chapter[], last: number | null): Chapter | undefined {
  const reached = lessons.filter((l) => l.id === last || l.progress.some((p) => p.sessions > 0));
  return reached.at(-1) ?? lessons[0];
}

/**
 * What is next, and the lesson it is in, for a screen that may not know yet
 * whether there is a voice. What is the same either way is said at once, and the
 * rest left undefined, so nobody is shown a step that is then taken back.
 */
export function nextStep(
  lessons: Chapter[],
  here: Here | null,
  voice: boolean | undefined,
): { step?: Step | null; lesson?: Chapter | null } {
  const step = upNext(lessons, here, voice ?? true);
  const lesson = step?.lesson ?? null;
  if (voice !== undefined) return { step, lesson };
  const silent = upNext(lessons, here, false);
  if (lesson?.id !== silent?.lesson.id) return {};
  return step?.spec === silent?.spec ? { step, lesson } : { lesson };
}

/** The names of the steps still to do, from where you are on, that need a voice. */
export function soundLeft(lessons: Chapter[], here: Here | null): string[] {
  const at = here ? Math.max(lessons.findIndex((l) => l.id === here.lessonId), 0) : 0;
  const names = lessons
    .slice(at)
    .flatMap((l) => stepsOf(l).filter((m) => m.needsVoice && !isDone(l, m.mode)))
    .map((m) => m.name);
  return [...new Set(names)];
}

/** The lesson with a step counted as finished now, before the server says so. */
function finish(lesson: Chapter, mode: StudyMode | undefined): Chapter {
  return {
    ...lesson,
    progress: lesson.progress.map((p) =>
      p.mode === mode
        ? { ...p, sessions: p.sessions + 1, lastEndedAt: new Date().toISOString() }
        : p,
    ),
  };
}

/**
 * A lesson by its book and number, "Hangul, Lesson 1": every book counts from 1.
 * The textbooks go by the part of their title that tells them apart. The space
 * before the number does not break, so no line begins with a stray "1".
 */
export const lessonName = ({ book, lessonNo }: Pick<Chapter, "book" | "lessonNo">) =>
  `${book.replace(/^Integrated Korean /, "")}, Lesson\u00a0${lessonNo}`;

/** "인사 — Greetings" in its two parts. A title with no Korean is all English. */
export function titleParts(title: string): { korean: string; english: string } {
  const [korean = "", ...rest] = title.split(/\s+[—–-]\s+/);
  return rest.length > 0 && /[가-힣]/.test(korean)
    ? { korean, english: rest.join(" ") }
    : { korean: "", english: title };
}

/** A lesson's intro as its first sentence and whatever follows. */
export function introParts(intro: string): { first: string; rest: string } {
  const end = /[.!?]\s+(?=[^a-z\s])/.exec(intro);
  if (!end) return { first: intro, rest: "" };
  return { first: intro.slice(0, end.index + 1), rest: intro.slice(end.index + end[0].length) };
}
