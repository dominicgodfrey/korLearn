import type { PracticeStep } from "./api";

/** "A", "A and B", or "A, B and C". */
function list(steps: Pick<PracticeStep, "title">[]): string {
  const titles = steps.map((s) => s.title);
  const last = titles.pop() ?? "";
  return titles.length > 0 ? `${titles.join(", ")} and ${last}` : last;
}

interface Row {
  title: string;
  asked: number;
  right: number;
}

/**
 * The sentence under a finished session's score. A pattern is only said to have
 * given trouble when it was missed more than once and more than any other: one
 * slip is not trouble, and with one pattern there is nothing to compare it with.
 */
export function howItWent(rows: readonly Row[]): string {
  const missed = (r: Row) => r.asked - r.right;
  const [worst, next] = [...rows].sort((a, b) => missed(b) - missed(a));
  const misses = rows.reduce((n, r) => n + missed(r), 0);
  if (!worst || misses === 0) return "Nothing missed. You can move on.";
  if (next && missed(worst) > 1 && missed(worst) > missed(next)) {
    return `${worst.title} gave you the most trouble. Go again while it is fresh.`;
  }
  return `You missed ${misses}. Go again while it is fresh.`;
}

/** Why a session opens on its first step: when it is all there is, and when more follows. */
const WHY: Partial<Record<PracticeStep["reason"], [alone: string, start: string]>> = {
  "weak spot": [
    "You keep missing this one, so every question is about it.",
    "This comes first, because you keep missing it",
  ],
  missed: [
    "You missed something here last time, so every question is about it.",
    "This comes first, because you missed something here last time",
  ],
  check: [
    "You have not tried this yet, and later patterns use it.",
    "This comes first, because later patterns use it and you have not tried it yet",
  ],
};

/**
 * What a practice session is for, in a sentence or two under the title of the
 * skill it is about: the one asked for when `focused`, else the first.
 *
 * The planner's reasons are its own words (see internal/skills/plan.go). What
 * matters here is only what comes first, and why that is worth doing.
 */
export function whyThis(steps: Pick<PracticeStep, "title" | "reason">[], focused: boolean): string {
  if (focused) {
    const before = steps.slice(0, -1);
    if (before.length === 0) return "Every question is about this one.";
    const what = before.length > 2 ? `${before.length} earlier things` : list(before);
    return `${what} ${before.length > 1 ? "come" : "comes"} first, because this builds on ${before.length > 1 ? "them" : "it"}.`;
  }
  const [first, ...rest] = steps;
  if (!first) return "";
  const [alone, start] = WHY[first.reason] ?? WHY["weak spot"]!;
  if (rest.length === 0) return alone;
  const used = first.reason === "weak spot" && rest.some((s) => s.reason === "follow-up");
  return `${start}${used ? " and later patterns use it" : ""}. Then ${rest.length > 3 ? `${rest.length} others` : list(rest)}.`;
}
