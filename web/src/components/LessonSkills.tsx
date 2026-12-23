import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, type Skill } from "../api";
import { Dot } from "../pages/SkillsPage";
import { lessonLabel, statusText } from "../skillUi";
import { langOf } from "../study";

const lineage = (id: string) => `/skills?focus=${encodeURIComponent(id)}&view=lineage`;

/**
 * The skills a lesson teaches, and the earlier skills it rests on. The second
 * list is the point: a lesson goes badly when something under it is weak, and
 * this is where you can see that before starting.
 */
export function LessonSkills({ chapterId }: { chapterId: number }) {
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  if (!map.data) return null;

  const skills = map.data.skills;
  const byId = new Map(skills.map((s) => [s.id, s]));
  const here = skills.filter((s) => s.chapterId === chapterId);
  if (here.length === 0) return null;

  const order = (s: Skill) => (s.kind === "vocab" ? 1 : 0);
  here.sort((a, b) => order(a) - order(b));
  const hereIds = new Set(here.map((s) => s.id));
  // Practise aims at the lesson's weakest tested pattern; with nothing tested
  // yet, at its first one.
  const tested = here.filter((s) => s.kind !== "vocab" && s.mastery.status !== "untested");
  const focus = tested.length
    ? tested.reduce((a, b) => (b.mastery.mastery < a.mastery.mastery ? b : a))
    : (here.find((s) => s.items > 0) ?? here[0]!);

  const upstream = [...new Set(here.flatMap((s) => s.requires))]
    .filter((id) => !hereIds.has(id))
    .map((id) => byId.get(id))
    .filter((s): s is Skill => s !== undefined);
  const rank = { weak: 0, shaky: 1, untested: 2, solid: 3 } as const;
  upstream.sort((a, b) => rank[a.mastery.status] - rank[b.mastery.status]);
  const shaky = upstream.filter(
    // Shaky with nothing missed is only new, or long ago: the diagnosis does not
    // call it a problem either.
    ({ mastery: m }) => m.status === "weak" || (m.status === "shaky" && m.missed),
  );

  return (
    <section className="mt-8">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
          Skills
        </h2>
        <Link
          to={`/practice?skill=${encodeURIComponent(focus.id)}`}
          className="text-sm text-stone-600 underline decoration-stone-300 underline-offset-4 hover:decoration-stone-600 dark:text-stone-300 dark:decoration-stone-600 dark:hover:decoration-stone-300"
        >
          Practice <span aria-hidden="true">→</span>
        </Link>
      </div>

      <ul className="grid gap-x-6 sm:grid-cols-2">
        {here.map((s) => (
          <SkillRow key={s.id} skill={s} />
        ))}
      </ul>

      {upstream.length > 0 && (
        <div className="mt-5 rounded-lg border border-stone-200 bg-white px-4 py-3 dark:border-stone-800 dark:bg-stone-900">
          <p className="text-sm text-stone-600 dark:text-stone-300">
            {shaky.length > 0
              ? `Built on ${earlier(upstream.length)}. ${shaky.length === 1 ? "One needs" : `${shaky.length} need`} work first.`
              : `Built on ${earlier(upstream.length)}.`}
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {upstream.map((s) => (
              <li key={s.id}>
                <Link
                  to={lineage(s.id)}
                  title={`${lessonLabel(s)} · ${statusText(s.mastery)}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 px-2.5 py-1 text-xs text-stone-700 transition-colors hover:border-stone-400 dark:border-stone-700 dark:text-stone-300 dark:hover:border-stone-500"
                >
                  <Dot status={s.mastery.status} size={7} />
                  <span lang={langOf(s.title)}>{s.title}</span>
                  <span className="sr-only">, {statusText(s.mastery)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function SkillRow({ skill: s }: { skill: Skill }) {
  return (
    <li>
      <Link
        to={lineage(s.id)}
        className="flex items-center gap-2 border-b border-stone-100 py-2 text-sm transition-colors hover:text-stone-950 dark:border-stone-800 dark:hover:text-white"
      >
        <Dot status={s.mastery.status} />
        <span
          lang={langOf(s.title)}
          className={
            s.kind === "vocab"
              ? "text-stone-500 dark:text-stone-400"
              : "text-stone-800 dark:text-stone-200"
          }
        >
          {s.title}
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-stone-500 dark:text-stone-400">
          {statusText(s.mastery)}
        </span>
      </Link>
    </li>
  );
}

/** "1 earlier skill" / "3 earlier skills". */
function earlier(n: number) {
  return `${n} earlier ${n === 1 ? "skill" : "skills"}`;
}
