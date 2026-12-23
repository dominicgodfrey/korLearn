/**
 * What one sitting holds, said in a sentence and one button. Only types are
 * imported from the app, so `npm test` can run it as is.
 */
import type { Chapter, Today } from "./api";
import { canRun, isDone, lessonName, stepLeft, stepPath, stepsOf, type Step } from "./lesson.ts";
import type { Progress } from "./place";

/** The most questions in "Just 5 minutes". Two of them at most are sentences; see Mix in internal/review. */
export const SHORT_REVIEW = 8;

export interface Sitting {
  to: string;
  /** Whether it goes on with something left part way. */
  resumes: boolean;
  /** One plain sentence or two. */
  holds: string;
  /** Whether it starts with what is due for review. */
  review: boolean;
  /** Whether a short review can be offered instead. */
  short: boolean;
}

/**
 * Review comes first when anything is due, then the next step of the lesson. A
 * review left part way is due, whatever the count says. Null when there is
 * neither: done for today.
 *
 * No minutes are promised. How long a sitting takes depends on how many words
 * have to come back, and there is nothing yet to base a guess on.
 */
export function plan(
  today: Pick<Today, "due" | "review" | "duePatterns">,
  /** How far a review was left. */
  reviewed: Progress | undefined,
  next: Step | null,
  /** How far the next step was left. */
  begun: Progress | undefined,
): Sitting | null {
  const name = next?.spec.name;
  const back = reviewed
    ? `${reviewed.total - reviewed.done} left to review`
    : today.review > 0
      ? `${whatIsDue(today)} to review`
      : null;
  if (back) {
    const then = next ? `, then ${begun ? "the rest of " : ""}${name}` : "";
    return { to: "/review", resumes: !!reviewed, holds: `${back}${then}.`, review: true, short: !reviewed };
  }
  if (!next) return null;
  const to = stepPath(next);
  if (!begun) return { to, resumes: false, holds: `${name}. ${next.spec.summary}`, review: false, short: false };
  // Learning words counts only those typed right, so its first pass is at 0.
  const far = begun.done > 0 ? `, ${begun.done} of ${begun.total} done` : "";
  return { to, resumes: true, holds: `Picking up ${name}${far}.`, review: false, short: false };
}

/**
 * What has been done today, once it is enough: a lesson finished, or a review
 * and a step. Null while it is not. Nothing is locked and nothing is counted up;
 * it only says that stopping here is fine, because the next word is better
 * learned tomorrow than tenth in a row.
 */
export function enoughToday(
  lessons: Chapter[],
  reviewedAt: string | null,
  voice: boolean,
  now: Date,
): string | null {
  const today = (at: string | null) => at !== null && new Date(at).toDateString() === now.toDateString();
  // Only the steps, since what a lesson has beside them is no part of finishing it.
  const steps = lessons.flatMap((lesson) =>
    stepsOf(lesson)
      .flatMap((m) => lesson.progress.filter((p) => p.mode === m.mode && today(p.lastEndedAt)))
      .map((p) => ({ lesson, first: p.sessions === 1, at: p.lastEndedAt! })),
  );
  // Finished today for the first time: going over an old step again finishes nothing.
  const whole = steps
    .filter(({ lesson, first }) => first && stepsOf(lesson).every((m) => isDone(lesson, m.mode) || !canRun(m, voice)))
    .reduce<(typeof steps)[number] | null>((a, b) => (a && a.at >= b.at ? a : b), null);
  if (whole) return `You finished ${lessonName(whole.lesson)} today.`;
  return steps.length > 0 && today(reviewedAt) ? "You did your review and finished a step today." : null;
}

/** What comes after a good place to stop: the step, and its lesson if that is another. */
export function afterwards(next: Step, at: number | null, begun: Progress | undefined): string {
  const where = next.lesson.id === at ? "" : `, in ${lessonName(next.lesson)}`;
  return `Next is ${begun ? "the rest of " : ""}${next.spec.name}${where}.`;
}

/**
 * Why there is no next step: everything is finished, or the end was reached
 * past lessons never done, or what is left is all sound and nothing here speaks.
 */
export function whyNothingNext(lessons: Chapter[], sound: string[]): string {
  if (sound.length > 0) {
    const [left, need] = sound.length === 1 ? ["Only listening is left", "It needs"] : ["Only listening steps are left", "They need"];
    return `${left}: ${sound.join(" and ")}. ${need} a Korean voice, and there isn\u2019t one here right now.`;
  }
  return lessons.every((l) => stepLeft(l, true) === null)
    ? "Every lesson is finished."
    : "You are at the end of the last lesson.";
}

/** "5 words", "8 words and 2 patterns", or "20 of the 43 words and patterns" when it is too many for one review. */
function whatIsDue({ due, review, duePatterns }: Pick<Today, "due" | "review" | "duePatterns">): string {
  const kinds = [
    { n: due - duePatterns, name: "word" },
    { n: duePatterns, name: "pattern" },
  ].filter(({ n }) => n > 0);
  return review < due
    ? `${review} of ${due} ${kinds.map(({ name }) => `${name}s`).join(" and ")}`
    : kinds.map(({ n, name }) => `${n} ${name}${n === 1 ? "" : "s"}`).join(" and ");
}

/** When something is next due, said as people say it: "tomorrow", "on Friday". */
export function whenDue(day: string, now: Date): string {
  const [y, m, d] = day.split("-").map(Number);
  const due = new Date(y!, m! - 1, d!);
  const days = Math.round(
    (due.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5,
  );
  if (days <= 1) return "tomorrow";
  return `on ${due.toLocaleDateString("en-US", days < 7 ? { weekday: "long" } : { month: "long", day: "numeric" })}`;
}
