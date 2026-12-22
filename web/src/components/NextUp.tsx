import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api } from "../api";
import { Dot } from "../pages/SkillsPage";
import { lessonLabel, statusText } from "../skillUi";
import { langOf } from "../study";
import { eyebrow, primaryButton } from "./Page";

/**
 * One line at the top of the lesson list: the most useful thing to fix right
 * now, from the diagnosis. Nothing shows until there is something to fix.
 */
export function NextUp() {
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const top = map.data?.diagnosis.find((f) => f.kind === "root");
  if (!map.data || !top) return null;

  const skill = map.data.skills.find((s) => s.id === top.skill.skill);
  if (!skill) return null;
  const n = top.explains.length;

  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-paper px-5 py-4">
      <div className="min-w-0 grow basis-60">
        <p className={`${eyebrow} font-semibold`}>Next up</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <Dot status={skill.mastery.status} />
          <span lang={langOf(skill.title)} className="font-medium">
            {skill.title}
          </span>
          <span className="text-sm text-quiet">
            {statusText(skill.mastery)} · {lessonLabel(skill)}
          </span>
        </p>
        <p className="mt-1 text-sm text-quiet">
          {n > 0
            ? `Likely behind ${n === 1 ? "1 other skill" : `${n} other skills`} slipping. Fixing it first saves the most work.`
            : "The weakest foundation in your skill map."}
        </p>
      </div>
      <div className="flex items-center gap-4">
        <Link
          to={`/skills?focus=${encodeURIComponent(skill.id)}&view=lineage`}
          className="text-sm text-quiet underline decoration-bar underline-offset-4 hover:decoration-ink"
        >
          See why
        </Link>
        <Link to={`/practice?skill=${encodeURIComponent(skill.id)}`} className={primaryButton}>
          Practice
        </Link>
      </div>
    </div>
  );
}
