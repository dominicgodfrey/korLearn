import type { Finding, Skill, SkillStatus } from "./api";

/**
 * Status colors are the reserved status palette (good / warning / critical),
 * plus a neutral for "untested". They mark state only, and always sit next to
 * a text label: color never carries the meaning alone.
 */
export const STATUS_COLOR: Record<SkillStatus, string> = {
  solid: "#0aac23",
  shaky: "#fbb315",
  weak: "#dc3c3d",
  untested: "#a8a29e",
};

export const STATUS_LABEL: Record<SkillStatus, string> = {
  solid: "Solid",
  shaky: "Shaky",
  weak: "Weak",
  untested: "Untested",
};

export const KIND_LABEL: Record<Skill["kind"], string> = {
  grammar: "Grammar",
  form: "Form",
  vocab: "Vocabulary",
  listening: "Listening",
  script: "Hangul",
};

export const REASON_LABEL: Record<string, string> = {
  foundation: "Foundation",
  target: "Focus",
  "weak spot": "Root cause",
  check: "Check",
  "follow-up": "Follow-up",
};

export function pctText(v: number): string {
  return `${Math.round(v * 100)}%`;
}

/** "Weak · 18%", or "Untested" when there is nothing to show a number for. */
export function statusText(s: { status: SkillStatus; mastery: number }): string {
  return s.status === "untested" ? "Untested" : `${STATUS_LABEL[s.status]} · ${pctText(s.mastery)}`;
}

export function lessonLabel(s: Skill): string {
  if (s.chapterId == null) return "Across lessons";
  // Every book counts from Lesson 1, so the number alone says little.
  return `${s.book.replace(/^Integrated Korean /, "")} · Lesson ${s.lessonNo}`;
}

/** Every skill reachable upstream through requires. */
export function ancestors(id: string, byId: Map<string, Skill>): Set<string> {
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    const cur = byId.get(stack.pop()!);
    for (const r of cur?.requires ?? []) {
      if (!out.has(r)) {
        out.add(r);
        stack.push(r);
      }
    }
  }
  return out;
}

/** Every skill that depends on id, directly or not. */
export function descendants(id: string, skills: Skill[]): Set<string> {
  const users = new Map<string, string[]>();
  for (const s of skills) for (const r of s.requires) users.set(r, [...(users.get(r) ?? []), s.id]);
  const out = new Set<string>();
  const stack = [id];
  while (stack.length) {
    for (const u of users.get(stack.pop()!) ?? []) {
      if (!out.has(u)) {
        out.add(u);
        stack.push(u);
      }
    }
  }
  return out;
}

/**
 * The deficit subgraph: every finding, what it explains, and the skills on
 * the paths between them, so the picture shows how a root reaches its
 * symptoms rather than two disconnected boxes.
 */
export function deficitSet(findings: Finding[], skills: Skill[]): Set<string> {
  const byId = new Map(skills.map((s) => [s.id, s]));
  const out = new Set<string>();
  for (const f of findings) {
    const root = f.skill.skill;
    out.add(root);
    const below = descendants(root, skills);
    for (const x of f.explains) {
      out.add(x);
      for (const a of ancestors(x, byId)) if (below.has(a)) out.add(a);
    }
  }
  return out;
}
