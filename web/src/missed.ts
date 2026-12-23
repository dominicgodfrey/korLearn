/**
 * What to show of a question that was missed, on the finish screen of its run.
 * Only types and sentence.ts are imported, so `npm test` can run it as is.
 */
import type { Exercise, PracticeItem } from "./api";
import { asAsked, fillIn } from "./sentence.ts";

/** A question that can be missed: an exercise, or a word (kind "recall"). */
export type Asked = Pick<Exercise, "prompt" | "answer" | "payload" | "english"> & {
  kind: PracticeItem["kind"];
};

/** The right answer, and in a line under it what that was the answer to. */
export function rightAnswer({ kind, prompt, answer, payload, english }: Asked): { answer: string; about: string } {
  const right = answer[0] ?? "";
  if (kind === "matching") {
    const pairs = payload?.pairs ?? [];
    return { answer: pairs.map(([l, r]) => `${l}\u00a0\u2013\u00a0${r}`).join(", "), about: prompt };
  }
  const whole = kind === "fill_blank" ? fillIn(prompt, right) : null;
  if (!whole) return { answer: right, about: asAsked(prompt) };
  return { answer: whole.korean || whole.before + whole.filled + whole.after, about: english };
}
