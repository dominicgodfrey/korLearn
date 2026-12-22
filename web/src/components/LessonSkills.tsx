import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, type Skill, type SkillStatus } from "../api";
import { lessonLabel, STATUS_COLOR, statusText } from "../skillUi";
import { langOf } from "../study";

const why = (id: string) => `/skills?focus=${encodeURIComponent(id)}`;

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
    : here[0]!;

  const upstream = [...new Set(here.flatMap((s) => s.requires))]
    .filter((id) => !hereIds.has(id))
    .map((id) => byId.get(id))
    .filter((s): s is Skill => s !== undefined);
  const rank = { weak: 0, shaky: 1, untested: 2, solid: 3 } as const;
  upstream.sort((a, b) => rank[a.mastery.status] - rank[b.mastery.status]);
  const shaky = upstream.filter((s) => s.mastery.status === "weak" || s.mastery.status === "shaky");

  return (
    <section className="mt-8">
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-quiet">
          Skills
        </h2>
        <Link
          to={`/practice?skill=${encodeURIComponent(focus.id)}`}
          className="text-sm text-quiet underline decoration-bar underline-offset-4 hover:decoration-ink"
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
        <div className="mt-5 rounded-lg border border-line bg-paper px-4 py-3">
          <p className="text-sm text-quiet">
            {shaky.length > 0
              ? `Built on ${earlier(upstream.length)}. ${shaky.length === 1 ? "One needs" : `${shaky.length} need`} work first.`
              : `Built on ${earlier(upstream.length)}.`}
          </p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {upstream.map((s) => (
              <li key={s.id}>
                <Link
                  to={why(s.id)}
                  title={`${lessonLabel(s)} · ${statusText(s.mastery)}`}
                  className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-ink transition-colors hover:border-edge"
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
        to={why(s.id)}
        className="flex items-center gap-2 border-b border-line py-2 text-sm transition-colors hover:text-ink"
      >
        <Dot status={s.mastery.status} />
        <span
          lang={langOf(s.title)}
          className={
            s.kind === "vocab"
              ? "text-quiet"
              : "text-ink"
          }
        >
          {s.title}
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-quiet">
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

function Dot({ status, size = 8 }: { status: SkillStatus; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: STATUS_COLOR[status] }}
    />
  );
}
