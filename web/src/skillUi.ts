import { titleParts } from "./explain.ts";
import type { Finding, Skill, SkillMap, SkillMastery, SkillStatus } from "./api";

export const STATUS_LABEL: Record<SkillStatus, string> = {
  solid: "Going well",
  shaky: "Getting there",
  weak: "Needs work",
  untested: "Not tried yet",
};

const MONTH = 30 * 24 * 60 * 60 * 1000;

/**
 * How a skill is going, in words. The estimate calls a skill untested whenever
 * it has too little to go on, which is not the same as never tried: there may
 * have been one answer, or many that are too old to say much.
 */
export function statusText(m: Pick<SkillMastery, "status" | "attempts" | "lastAt">): string {
  if (m.status !== "untested" || m.attempts === 0) return STATUS_LABEL[m.status];
  const old = m.lastAt !== null && Date.now() - Date.parse(m.lastAt) > MONTH;
  return old ? "Not practiced lately" : "Just started";
}

type Counts = Pick<SkillMastery, "attempts" | "misses">;

/** How the first tries went, as a count: "missed 4 of 6". */
export function triesText({ attempts, misses }: Counts): string {
  if (attempts === 0) return "not tried yet";
  return misses === 0 ? `${attempts} of ${attempts} right` : `missed ${misses} of ${attempts}`;
}

/** The skills taught later that are built directly on this one. */
export function usedIn(id: string, skills: Skill[]): Skill[] {
  return skills.filter((s) => s.requires.includes(id));
}

/**
 * The skills needing work whose trouble is put down to this one, which may
 * itself be doing better than they are: that is why it is the one to start with.
 */
function restingOn(id: string, { skills, diagnosis }: SkillMap): Skill[] {
  const root = diagnosis.find((f) => f.kind === "root" && f.skill.skill === id);
  return skills.filter((s) => root?.explains.includes(s.id));
}

/**
 * How a skill is going, in a list of them. The one to start with says so, or
 * "Getting there" would seem to argue with Progress, which puts it first.
 */
export function rowText(s: Skill, map: SkillMap): string {
  const status = statusText(s.mastery);
  return restingOn(s.id, map).length > 0 ? `${status}, start here` : status;
}

/**
 * The one line about a skill: "Missed 4 of 6. 2 later patterns use it.", or
 * why it comes before the ones that are going worse.
 */
export function factText(s: Skill, map: SkillMap): string {
  const { skills } = map;
  const tries = triesText(s.mastery);
  const [first, ...others] = restingOn(s.id, map);
  if (first) {
    const { name, korean } = titleParts(first.title);
    const more = others.length > 0 ? ` and ${others.length} more` : "";
    return `${tries[0]!.toUpperCase()}${tries.slice(1)}. It comes first because you need it for ${name || korean}${more}.`;
  }
  const n = usedIn(s.id, skills).length;
  const later = n === 0 ? "" : n === 1 ? " 1 later pattern uses it." : ` ${n} later patterns use it.`;
  return `${tries[0]!.toUpperCase()}${tries.slice(1)}.${later}`;
}

/**
 * What is worth fixing, first things first: the weak skills with nothing weak
 * under them, and the patterns with a miss not yet put right. The order is the
 * diagnosis's own, which is the one practice goes by too. The diagnosis also names
 * untried skills that might be the cause; those are not gaps, and practice checks
 * them after the gaps.
 */
export function gaps({ skills, diagnosis }: SkillMap): Skill[] {
  const byId = new Map(skills.map((s) => [s.id, s]));
  return diagnosis
    .filter((f) => f.kind !== "probe")
    .map((f) => byId.get(f.skill.skill))
    .filter((s): s is Skill => s !== undefined);
}

/** What a skill rests on and what uses it, and which of them to start with. */
export interface Chain {
  restsOn: Skill[];
  usedIn: Skill[];
  /** Where to start; null when nothing here needs fixing. */
  start: string | null;
}

/**
 * The written chain for one skill. When its trouble comes from further down
 * than what it rests on directly, that skill is put first in the chain, since
 * it is the one to start with.
 */
export function chainOf(skill: Skill, { skills, diagnosis }: SkillMap): Chain {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const restsOn = skill.requires.map((id) => byId.get(id)).filter((s): s is Skill => s !== undefined);
  const isGap = (f: Finding) => f.kind !== "probe" && f.skill.skill === skill.id;
  const cause = diagnosis.find((f) => f.kind === "root" && f.explains.includes(skill.id));
  let start: string | null = null;
  if (cause) {
    start = cause.skill.skill;
    const under = byId.get(start);
    if (under && !restsOn.includes(under)) restsOn.unshift(under);
  } else if (diagnosis.some(isGap) || skill.mastery.status === "weak") {
    start = skill.id;
  }
  // Those in trouble first: they are why this one matters.
  const trouble = (s: Skill) => (s.mastery.status === "weak" ? 0 : s.mastery.status === "shaky" ? 1 : 2);
  return { restsOn, usedIn: usedIn(skill.id, skills).sort((a, b) => trouble(a) - trouble(b)), start };
}

export function lessonLabel(s: Skill): string {
  if (s.chapterId == null) return "Across lessons";
  // Every book counts from Lesson 1, so the number alone says little.
  return `${s.book.replace(/^Integrated Korean /, "")} · Lesson ${s.lessonNo}`;
}
