import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Link, useSearchParams } from "react-router";

import { api, type Finding, type Skill, type SkillItem, type SkillStatus } from "../api";
import { MasteryChart } from "../components/MasteryChart";
import { ErrorBox, Loading, Page } from "../components/Page";
import { SkillGraph } from "../components/SkillGraph";
import {
  KIND_LABEL,
  STATUS_COLOR,
  STATUS_LABEL,
  ancestors,
  deficitSet,
  descendants,
  lessonLabel,
  pctText,
  statusText,
} from "../skillUi";

type View = "gaps" | "lineage" | "all";

/**
 * Skills: where you stand, what is holding you back, and why.
 *
 * The page reads top to bottom as the questions a tutor would answer: how am
 * I doing overall, where should I start, how do my gaps connect, and what
 * exactly is in each skill. The graph is the middle of that, not the point of
 * it — the "start here" list is what most visits need.
 */
export function SkillsPage() {
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const [params, setParams] = useSearchParams();
  const selected = params.get("focus");
  const view: View = (params.get("view") as View) ?? "gaps";

  const set = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  const skills = useMemo(() => map.data?.skills ?? [], [map.data]);
  const findings = useMemo(() => map.data?.diagnosis ?? [], [map.data]);
  const byId = useMemo(() => new Map(skills.map((s) => [s.id, s])), [skills]);

  const gaps = useMemo(() => deficitSet(findings, skills), [findings, skills]);
  const fallback: View = gaps.size > 0 ? "gaps" : "all";
  const effectiveView: View =
    view === "lineage" ? (selected ? "lineage" : fallback) : view === "gaps" ? fallback : "all";

  // What the graph draws, and which of it is only there for context: in the
  // gaps view, the solid skills your gaps are built on, so a root is never
  // shown floating free of what it rests on.
  const { graphSkills, context } = useMemo(() => {
    if (effectiveView === "all") return { graphSkills: skills.filter((s) => s.kind !== "vocab"), context: new Set<string>() };
    if (effectiveView === "lineage" && selected) {
      const keep = new Set([selected, ...ancestors(selected, byId), ...descendants(selected, skills)]);
      return { graphSkills: skills.filter((s) => keep.has(s.id)), context: new Set<string>() };
    }
    const ctx = new Set<string>();
    for (const id of gaps) for (const r of byId.get(id)?.requires ?? []) if (!gaps.has(r)) ctx.add(r);
    return { graphSkills: skills.filter((s) => gaps.has(s.id) || ctx.has(s.id)), context: ctx };
  }, [skills, gaps, byId, selected, effectiveView]);

  // Choosing a skill from outside the graph opens its lineage: the tree of
  // what it rests on and what rests on it.
  const focusLineage = (id: string) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set("focus", id);
        next.set("view", "lineage");
        return next;
      },
      { replace: true },
    );
  const roots = useMemo(
    () => new Set(findings.filter((f) => f.kind === "root").map((f) => f.skill.skill)),
    [findings],
  );

  return (
    <Page wide>
      <h1 className="text-2xl font-semibold tracking-tight">Skills</h1>
      <p className="mt-1 max-w-2xl text-sm text-stone-500">
        Every pattern, form and word set in the course, and what each is built on. Misses are
        traced upstream, so what you see here points at the cause, not the symptom.
      </p>

      {map.error && <ErrorBox error={map.error} />}
      {map.isPending && <Loading what="skills" />}

      {map.data && skills.length === 0 && (
        <p className="mt-6 text-sm text-stone-500">
          No skill map loaded. Add a <code>skills.json</code> next to your lessons.
        </p>
      )}

      {map.data && skills.length > 0 && (
        <>
          <Summary skills={skills} />
          <StartHere findings={findings} byId={byId} onFocus={focusLineage} />

          <section className="mt-12">
            <div className="mb-3 flex flex-wrap items-center gap-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">
                How it connects
              </h2>
              <Segmented
                value={effectiveView}
                onChange={(v) => set("view", v)}
                options={[
                  { value: "gaps", label: "Your gaps", disabled: gaps.size === 0 },
                  { value: "lineage", label: "Selected skill", disabled: !selected },
                  { value: "all", label: "Everything" },
                ]}
              />
              <span className="text-xs text-stone-400">
                Left is the foundation, right is what builds on it. Hover a skill to trace its
                line.
              </span>
            </div>
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
              <div className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900">
                <SkillGraph
                  skills={graphSkills}
                  selected={selected}
                  onSelect={(id) => set("focus", selected === id ? null : id)}
                  roots={roots}
                  context={context}
                />
                <Legend />
              </div>
              {selected && byId.get(selected) && (
                <SkillPanel
                  key={selected}
                  skill={byId.get(selected)!}
                  all={skills}
                  onFocus={focusLineage}
                  onClose={() => set("focus", null)}
                />
              )}
            </div>
          </section>

          <AllSkills skills={skills} selected={selected} onFocus={focusLineage} />
        </>
      )}
    </Page>
  );
}

export function Dot({ status, size = 8 }: { status: SkillStatus; size?: number }) {
  return (
    <span
      aria-hidden
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: STATUS_COLOR[status] }}
    />
  );
}

const ORDER = ["weak", "shaky", "solid", "untested"] as const;

function Summary({ skills }: { skills: Skill[] }) {
  const counts = ORDER.map((st) => ({ st, n: skills.filter((s) => s.mastery.status === st).length }));
  const total = skills.length;
  return (
    <section className="mt-8">
      <div
        className="flex h-2 gap-0.5 overflow-hidden rounded-full"
        role="img"
        aria-label={counts.map((c) => `${c.n} ${c.st}`).join(", ")}
      >
        {counts.map(
          (c) =>
            c.n > 0 && (
              <div
                key={c.st}
                title={`${STATUS_LABEL[c.st]}: ${c.n}`}
                style={{ flexGrow: c.n, background: STATUS_COLOR[c.st] }}
                className={c.st === "untested" ? "opacity-40" : ""}
              />
            ),
        )}
      </div>
      <dl className="mt-3 flex flex-wrap items-center gap-x-8 gap-y-2 text-sm">
        {counts.map((c) => (
          <div key={c.st} className="flex items-center gap-2">
            <Dot status={c.st} />
            <dt className="text-stone-500">{STATUS_LABEL[c.st]}</dt>
            <dd className="font-medium tabular-nums">{c.n}</dd>
          </div>
        ))}
        <div className="ml-auto text-stone-400 tabular-nums">{total} skills</div>
      </dl>
    </section>
  );
}

function StartHere({
  findings,
  byId,
  onFocus,
}: {
  findings: Finding[];
  byId: Map<string, Skill>;
  onFocus: (id: string) => void;
}) {
  const title = (id: string) => byId.get(id)?.title ?? id;
  const top = findings.slice(0, 3);
  return (
    <section className="mt-10">
      <div className="mb-3 flex items-center gap-4">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500">Start here</h2>
        {top.length > 0 && (
          <Link
            to="/practice"
            className="ml-auto rounded-md bg-stone-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-white"
          >
            Practise these
          </Link>
        )}
      </div>
      {top.length === 0 ? (
        <p className="rounded-xl border border-dashed border-stone-300 px-5 py-6 text-sm text-stone-500 dark:border-stone-700">
          Nothing flagged yet. Weak spots appear here once a skill has a few misses behind it, and
          they point at the most basic thing that is missing.
        </p>
      ) : (
        <ol className="grid gap-3 md:grid-cols-3">
          {top.map((f, i) => (
            <li
              key={f.kind + f.skill.skill}
              className="flex flex-col rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-900"
            >
              <div className="text-xs text-stone-500">
                <span className="tabular-nums">{i + 1}</span>
                <span className="mx-1.5">·</span>
                {f.kind === "probe" ? "Worth checking" : "Likely root cause"}
              </div>
              <button
                onClick={() => onFocus(f.skill.skill)}
                className="font-korean mt-1.5 text-left text-lg font-medium hover:underline"
              >
                {title(f.skill.skill)}
              </button>
              <div className="mt-1 flex items-center gap-2 text-sm text-stone-600 dark:text-stone-300">
                <Dot status={f.skill.status} />
                {f.kind === "probe"
                  ? "Never practised"
                  : `${statusText(f.skill)} over ${f.skill.attempts} answer${f.skill.attempts === 1 ? "" : "s"}`}
              </div>
              <p className="mt-3 flex-1 text-sm text-stone-600 dark:text-stone-300">
                {f.kind === "probe" ? (
                  <>It sits under skills you are missing. A few items will show whether it is the cause.</>
                ) : f.explains.length > 0 ? (
                  <>
                    Probably why{" "}
                    <span className="font-korean">{f.explains.slice(0, 3).map(title).join(", ")}</span>
                    {f.explains.length > 3 ? ` and ${f.explains.length - 3} more` : ""}{" "}
                    {f.explains.length === 1 ? "is" : "are"} slipping.
                  </>
                ) : (
                  <>Weak on its own. What it builds on looks fine, so practise it directly.</>
                )}
              </p>
              <Link
                to={`/practice?skill=${encodeURIComponent(f.skill.skill)}`}
                className="mt-4 self-start text-sm font-medium hover:underline"
              >
                Practise this →
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
}) {
  return (
    <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-sm dark:border-stone-800 dark:bg-stone-900">
      {options.map((o) => (
        <button
          key={o.value}
          disabled={o.disabled}
          onClick={() => onChange(o.value)}
          className={[
            "rounded-md px-3 py-1",
            value === o.value
              ? "bg-stone-900 text-white dark:bg-stone-100 dark:text-stone-900"
              : "text-stone-600 hover:text-stone-900 disabled:opacity-40 dark:text-stone-400",
          ].join(" ")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Legend() {
  return (
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-stone-100 pt-3 text-xs text-stone-500 dark:border-stone-800">
      {ORDER.map((s) => (
        <span key={s} className="flex items-center gap-1.5">
          <Dot status={s} size={7} />
          {STATUS_LABEL[s]}
        </span>
      ))}
      <span className="ml-auto">Weak is under 60%, solid is 80% and up</span>
    </div>
  );
}

function SkillPanel({
  skill,
  all,
  onFocus,
  onClose,
}: {
  skill: Skill;
  all: Skill[];
  onFocus: (id: string) => void;
  onClose: () => void;
}) {
  const history = useQuery({
    queryKey: ["skillHistory", skill.id],
    queryFn: () => api.skillHistory(skill.id),
  });
  const items = useQuery({ queryKey: ["skillItems", skill.id], queryFn: () => api.skillItems(skill.id) });
  const byId = new Map(all.map((s) => [s.id, s]));
  const unlocks = all.filter((s) => s.requires.includes(skill.id));

  return (
    <aside className="w-full shrink-0 rounded-xl border border-stone-200 bg-white p-5 lg:sticky lg:top-6 lg:w-96 dark:border-stone-800 dark:bg-stone-900">
      <div className="flex items-start gap-3">
        <div className="min-w-0">
          <p className="text-xs text-stone-500">
            {KIND_LABEL[skill.kind]} · {lessonLabel(skill)}
          </p>
          <h3 className="font-korean mt-0.5 text-xl font-medium">{skill.title}</h3>
        </div>
        <button
          onClick={onClose}
          aria-label="Close"
          className="ml-auto text-stone-400 hover:text-stone-700 dark:hover:text-stone-200"
        >
          ✕
        </button>
      </div>

      <div className="mt-3 flex items-center gap-2 text-sm">
        <Dot status={skill.mastery.status} />
        <span className="font-medium">{STATUS_LABEL[skill.mastery.status]}</span>
        {skill.mastery.status !== "untested" && (
          <span className="tabular-nums text-stone-500">
            {pctText(skill.mastery.mastery)} · {skill.mastery.attempts} answers
          </span>
        )}
      </div>

      {skill.summary && <p className="mt-3 text-sm text-stone-600 dark:text-stone-300">{skill.summary}</p>}

      <div className="mt-4">{history.data && <MasteryChart points={history.data} />}</div>

      <Related label="Built on" ids={skill.requires} byId={byId} onFocus={onFocus} empty="Nothing in the map." />
      <Related label="Unlocks" ids={unlocks.map((s) => s.id)} byId={byId} onFocus={onFocus} empty="Nothing yet." />

      <div className="mt-5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Items</h4>
        {items.isPending && <Loading what="items" />}
        {items.data?.length === 0 && <p className="mt-1 text-sm text-stone-400">No items drill this skill yet.</p>}
        {items.data && items.data.length > 0 && <ItemList items={items.data} />}
      </div>

      <div className="mt-5 flex items-center gap-4">
        <Link
          to={`/practice?skill=${encodeURIComponent(skill.id)}`}
          className="rounded-md bg-stone-900 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
        >
          Practise
        </Link>
        {skill.source && <span className="text-xs text-stone-400">{skill.source}</span>}
      </div>
    </aside>
  );
}

function Related({
  label,
  ids,
  byId,
  onFocus,
  empty,
}: {
  label: string;
  ids: string[];
  byId: Map<string, Skill>;
  onFocus: (id: string) => void;
  empty: string;
}) {
  return (
    <div className="mt-5">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</h4>
      {ids.length === 0 ? (
        <p className="mt-1 text-sm text-stone-400">{empty}</p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {ids.map((id) => {
            const s = byId.get(id);
            if (!s) return null;
            return (
              <li key={id}>
                <button
                  onClick={() => onFocus(id)}
                  className="flex w-full items-center gap-2 text-left text-sm hover:underline"
                >
                  <Dot status={s.mastery.status} size={7} />
                  <span className="font-korean truncate">{s.title}</span>
                  <span className="ml-auto shrink-0 text-xs text-stone-400">{statusText(s.mastery)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function ItemList({ items }: { items: SkillItem[] }) {
  // Misses first: they are why the skill looks the way it does.
  const rank = (it: SkillItem) => (it.record.lastCorrect === false ? 0 : it.record.lastCorrect === null ? 1 : 2);
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  return (
    <ul className="mt-1.5 max-h-64 space-y-1 overflow-y-auto pr-1">
      {sorted.map((it) => (
        <li key={it.itemType + it.itemId} className="flex items-baseline gap-2 text-sm">
          <span
            className={
              it.record.lastCorrect === false
                ? "text-red-600 dark:text-red-400"
                : it.record.lastCorrect
                  ? "text-green-700 dark:text-green-400"
                  : "text-stone-300 dark:text-stone-600"
            }
            aria-label={
              it.record.lastCorrect === null ? "not tried" : it.record.lastCorrect ? "last right" : "last wrong"
            }
          >
            {it.record.lastCorrect === null ? "○" : it.record.lastCorrect ? "✓" : "✕"}
          </span>
          <span className="font-korean min-w-0 truncate" title={it.text}>
            {it.text}
          </span>
          {it.record.attempts > 0 && (
            <span className="ml-auto shrink-0 text-xs tabular-nums text-stone-400">
              {it.record.correct}/{it.record.attempts}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

function AllSkills({
  skills,
  selected,
  onFocus,
}: {
  skills: Skill[];
  selected: string | null;
  onFocus: (id: string) => void;
}) {
  const groups: { label: string; skills: Skill[] }[] = [];
  for (const s of skills) {
    const label = lessonLabel(s);
    let g = groups.find((x) => x.label === label);
    if (!g) groups.push((g = { label, skills: [] }));
    g.skills.push(s);
  }
  return (
    <section className="mt-14">
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-stone-500">All skills</h2>
      <div className="grid gap-x-12 gap-y-8 md:grid-cols-2">
        {groups.map((g) => (
          <div key={g.label}>
            <h3 className="mb-1.5 text-sm font-medium text-stone-700 dark:text-stone-300">{g.label}</h3>
            <ul className="divide-y divide-stone-100 dark:divide-stone-800/70">
              {g.skills.map((s) => (
                <li key={s.id}>
                  <button
                    onClick={() => {
                      onFocus(s.id);
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}
                    className={`flex w-full items-center gap-2.5 rounded px-1 py-1.5 text-left text-sm hover:bg-stone-100 dark:hover:bg-stone-900 ${
                      selected === s.id ? "font-medium" : ""
                    }`}
                  >
                    <Dot status={s.mastery.status} size={7} />
                    <span className="font-korean truncate">{s.title}</span>
                    <span className="ml-auto shrink-0 text-xs text-stone-400">{KIND_LABEL[s.kind]}</span>
                    <span className="w-24 shrink-0 text-right text-xs tabular-nums text-stone-500">
                      {statusText(s.mastery)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
