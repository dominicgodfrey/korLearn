/**
 * What one sitting holds, said in a sentence and one button. Only types are
 * imported from the app, so `npm test` can run it as is.
 */
import type { Today } from "./api";
import { stepPath, type Step } from "./lesson.ts";
import type { Progress } from "./place";

/** The most words in "Just 5 minutes". */
export const SHORT_REVIEW = 8;

export interface Sitting {
  to: string;
  /** Whether it goes on with something left part way. */
  resumes: boolean;
  /** One plain sentence or two. */
  holds: string;
  /** Whether a short review can be offered instead. */
  short: boolean;
}

/**
 * Review comes first when words are due, then the next step of the lesson. A
 * review left part way is due, whatever the count says. Null when there is
 * neither: done for today.
 *
 * No minutes are promised. How long a sitting takes depends on how many words
 * have to come back, and there is nothing yet to base a guess on.
 */
export function plan(
  today: Pick<Today, "due" | "review">,
  /** How far a review was left. */
  reviewed: Progress | undefined,
  next: Step | null,
  /** How far the next step was left. */
  begun: Progress | undefined,
): Sitting | null {
  const name = next?.spec.name;
  const words = reviewed
    ? `${count(reviewed.total - reviewed.done)} left to review`
    : today.review > 0
      ? today.review < today.due
        ? `${today.review} of the ${today.due} words back for review`
        : `${count(today.review)} back for review`
      : null;
  if (words) {
    const then = next ? `, then ${begun ? "the rest of " : ""}${name}` : "";
    return { to: "/review", resumes: !!reviewed, holds: `${words}${then}.`, short: !reviewed };
  }
  if (!next) return null;
  const to = stepPath(next);
  if (!begun) return { to, resumes: false, holds: `${name}. ${next.spec.summary}`, short: false };
  // Learning words counts only those typed right, so its first pass is at 0.
  const far = begun.done > 0 ? `, ${begun.done} of ${begun.total} done` : "";
  return { to, resumes: true, holds: `Picking up ${name}${far}.`, short: false };
}

function count(words: number): string {
  return `${words} ${words === 1 ? "word" : "words"}`;
}

/** When words are next due, said as people say it: "tomorrow", "on Friday". */
export function whenDue(day: string, now: Date): string {
  const [y, m, d] = day.split("-").map(Number);
  const due = new Date(y!, m! - 1, d!);
  const days = Math.round(
    (due.getTime() - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 864e5,
  );
  if (days <= 1) return "tomorrow";
  return `on ${due.toLocaleDateString("en-US", days < 7 ? { weekday: "long" } : { month: "long", day: "numeric" })}`;
}
