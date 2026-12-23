import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigationType, useSearchParams } from "react-router";

import { api, type Finding, type Skill, type SkillItem, type SkillStatus } from "../api";
import { MasteryChart } from "../components/MasteryChart";
import { ErrorBox, Loading, Page, primaryButton } from "../components/Page";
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
import { langOf } from "../study";
import { isSecondClick } from "../step";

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
  const focusParam = params.get("focus");
  const view: View = (params.get("view") as View) ?? "gaps";

  const set = (key: string, value: string | null) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );

  // Closing the details takes the view they opened with them; otherwise the next
  // skill picked in the graph would shrink the graph to its line. One change of
  // the address: a second one in the same moment would start from the old one
  // and put the skill back.
  const close = (id: string) => {
    returnFocus.current = id;
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.delete("focus");
        if (next.get("view") === "lineage") next.delete("view");
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  };

  const skills = useMemo(() => map.data?.skills ?? [], [map.data]);
  const findings = useMemo(() => map.data?.diagnosis ?? [], [map.data]);
  const byId = useMemo(() => new Map(skills.map((s) => [s.id, s])), [skills]);
  // A link to a skill that is no longer in the map selects nothing, rather
  // than drawing the lineage of a skill that is not there.
  const selected = focusParam !== null && byId.has(focusParam) ? focusParam : null;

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
  // what it rests on and what rests on it. Focus follows to the details
  // panel, since the list it was chosen from may be far down the page; a
  // choice made in the graph leaves focus in the graph. Arriving on a link to
  // a skill counts as choosing it; coming back to one does not, or it would
  // override the place on the page being restored.
  const navigation = useNavigationType();
  const [focusPanel, setFocusPanel] = useState(focusParam !== null && navigation !== "POP");
  // Counts those choices, so picking the skill that is already open brings its
  // panel back into view instead of doing nothing.
  const [picks, setPicks] = useState(0);
  const focusLineage = (id: string) => {
    setFocusPanel(true);
    setPicks((n) => n + 1);
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        next.set("focus", id);
        next.set("view", "lineage");
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  };
  const roots = useMemo(
    () => new Set(findings.filter((f) => f.kind === "root").map((f) => f.skill.skill)),
    [findings],
  );

  // Closing the panel hands focus back to the skill's node in the graph, once
  // the graph has redrawn without the panel; if the view no longer shows that
  // skill, to the graph's first node, so focus is never dropped to the page.
  const graphBox = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<string | null>(null);
  useEffect(() => {
    const id = returnFocus.current;
    // Still open: the address changes a moment after the click does.
    if (id === null || id === selected) return;
    returnFocus.current = null;
    const box = graphBox.current;
    const node =
      box?.querySelector<SVGGElement>(`[data-skill="${CSS.escape(id)}"]`) ??
      box?.querySelector<SVGGElement>("[data-skill]");
    node?.focus();
  });

  return (
    <Page wide title="Skills">
      <h1 className="text-2xl font-semibold tracking-tight">Skills</h1>
      <p className="mt-1 max-w-2xl text-sm text-stone-500 dark:text-stone-400">
        Every pattern, form and word set in the course, and what each is built on. Misses are
        traced upstream, so what you see here points at the cause, not the symptom.
      </p>

      {map.error && (
        <div className="mt-6">
          <ErrorBox error={map.error} title="Your skills couldn't be loaded" />
        </div>
      )}
      {map.isPending && (
        <div className="mt-6">
          <Loading what="your skills" />
        </div>
      )}

      {map.data && skills.length === 0 && (
        <p className="mt-6 text-sm text-stone-500 dark:text-stone-400">
          No skills to show yet. They appear here once lessons that come with a skill map are
          added to korLearn&rsquo;s content folder and korLearn is restarted.
        </p>
      )}

      {map.data && skills.length > 0 && (
        <>
          <Summary skills={skills} />
          <StartHere findings={findings} byId={byId} onFocus={focusLineage} />

          <section className="mt-12">
            <div className="mb-3 flex flex-wrap items-center gap-4">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
                How it connects
              </h2>
              <Segmented
                label="Show in the graph"
                value={effectiveView}
                onChange={(v) => set("view", v)}
                options={[
                  { value: "gaps", label: "Your gaps", disabled: gaps.size === 0 },
                  { value: "lineage", label: "Selected skill", disabled: !selected },
                  { value: "all", label: "Everything" },
                ]}
              />
              <span className="text-xs text-stone-500 dark:text-stone-400">
                Left is the foundation, right is what builds on it. Hover or focus a skill to
                trace its line.
              </span>
            </div>
            <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
              <div
                ref={graphBox}
                className="min-w-0 flex-1 rounded-xl border border-stone-200 bg-white p-4 dark:border-stone-800 dark:bg-stone-900"
              >
                <SkillGraph
                  skills={graphSkills}
                  selected={selected}
                  onSelect={(id) => {
                    setFocusPanel(false);
                    if (selected === id) close(id);
                    else set("focus", id);
                  }}
                  roots={roots}
                  context={context}
                />
                <Legend />
              </div>
              {selected !== null && byId.has(selected) && (
                <SkillPanel
                  key={`${selected}:${picks}`}
                  skill={byId.get(selected)!}
                  all={skills}
                  onFocus={focusLineage}
                  onClose={() => close(selected)}
                  takeFocus={focusPanel}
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
      aria-hidden="true"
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
            <dt className="text-stone-500 dark:text-stone-400">{STATUS_LABEL[c.st]}</dt>
            <dd className="font-medium tabular-nums">{c.n}</dd>
          </div>
        ))}
        <div className="ml-auto tabular-nums text-stone-500 dark:text-stone-400">
          {total} {total === 1 ? "skill" : "skills"}
        </div>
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
        <h2 className="text-sm font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
          Start here
        </h2>
        {top.length > 0 && (
          <Link to="/practice" className={`${primaryButton} ml-auto`}>
            Practice these
          </Link>
        )}
      </div>
      {top.length === 0 ? (
        <p className="rounded-xl border border-dashed border-stone-300 px-5 py-6 text-sm text-stone-500 dark:border-stone-700 dark:text-stone-400">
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
              <div className="text-xs text-stone-500 dark:text-stone-400">
                <span className="tabular-nums">{i + 1}</span>
                <span aria-hidden="true" className="mx-1.5">
                  ·
                </span>
                {f.kind === "probe" ? "Worth checking" : "Likely root cause"}
              </div>
              <button
                type="button"
                lang={langOf(title(f.skill.skill))}
                onClick={(e) => !isSecondClick(e) && onFocus(f.skill.skill)}
                className="mt-1.5 text-left text-lg font-medium hover:underline"
              >
                {title(f.skill.skill)}
              </button>
              <div className="mt-1 flex items-center gap-2 text-sm text-stone-600 dark:text-stone-300">
                <Dot status={f.skill.status} />
                {f.kind === "probe"
                  ? f.skill.attempts === 0
                    ? "Never practiced"
                    : STATUS_LABEL.untested
                  : `${statusText(f.skill)} over ${f.skill.attempts} answer${f.skill.attempts === 1 ? "" : "s"}`}
              </div>
              <p className="mt-3 flex-1 text-sm text-stone-600 dark:text-stone-300">
                {f.kind === "probe" ? (
                  <>It sits under skills you are missing. A few items will show whether it is the cause.</>
                ) : f.explains.length > 0 ? (
                  <>
                    Probably why{" "}
                    <span lang={langOf(f.explains.slice(0, 3).map(title).join(""))}>
                      {f.explains.slice(0, 3).map(title).join(", ")}
                    </span>
                    {f.explains.length > 3 ? ` and ${f.explains.length - 3} more` : ""}{" "}
                    {f.explains.length === 1 ? "is" : "are"} slipping.
                  </>
                ) : (
                  // Not said while something it builds on is up for checking, nor
                  // of a skill that builds on nothing.
                  <>
                    Weak on its own.
                    {(byId.get(f.skill.skill)?.requires.length ?? 0) > 0 &&
                      !findings.some((o) => o.kind === "probe" && o.explains.includes(f.skill.skill)) &&
                      " What it builds on looks fine, so practice it directly."}
                  </>
                )}
              </p>
              <Link
                to={`/practice?skill=${encodeURIComponent(f.skill.skill)}`}
                className="mt-4 self-start text-sm font-medium hover:underline"
              >
                Practice this <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; disabled?: boolean }[];
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5 text-sm dark:border-stone-800 dark:bg-stone-900"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          // aria-disabled, not disabled: an option that does not apply yet
          // stays reachable, and its title says why.
          aria-disabled={o.disabled || undefined}
          title={o.disabled ? "Nothing to show here yet" : undefined}
          onClick={() => {
            if (!o.disabled) onChange(o.value);
          }}
          className={[
            "rounded-md px-3 py-1 transition-colors",
            value === o.value
              ? "bg-stone-800 text-white dark:bg-stone-200 dark:text-stone-900"
              : o.disabled
                ? "cursor-not-allowed text-stone-400 dark:text-stone-600"
                : "text-stone-600 hover:text-stone-900 dark:text-stone-400 dark:hover:text-stone-100",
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
    <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-stone-100 pt-3 text-xs text-stone-500 dark:border-stone-800 dark:text-stone-400">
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
  takeFocus,
}: {
  skill: Skill;
  all: Skill[];
  onFocus: (id: string) => void;
  onClose: () => void;
  takeFocus: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The panel is keyed by skill, so this runs once for each skill opened;
  // takeFocus is read as it was at that moment.
  const focusOnOpen = useRef(takeFocus);
  useEffect(() => {
    if (focusOnOpen.current) heading.current?.focus();
  }, []);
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
          <p className="text-xs text-stone-500 dark:text-stone-400">
            {KIND_LABEL[skill.kind] !== skill.book && `${KIND_LABEL[skill.kind]} · `}
            {lessonLabel(skill)}
          </p>
          <h3
            ref={heading}
            tabIndex={-1}
            lang={langOf(skill.title)}
            className="mt-0.5 text-xl font-medium focus:outline-none"
          >
            {skill.title}
          </h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close skill details"
          className="ml-auto inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-stone-500 transition-colors hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100"
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>

      <div className="mt-3 flex items-center gap-2 text-sm">
        <Dot status={skill.mastery.status} />
        <span className="font-medium">{STATUS_LABEL[skill.mastery.status]}</span>
        {skill.mastery.status !== "untested" && (
          <span className="tabular-nums text-stone-500 dark:text-stone-400">
            {pctText(skill.mastery.mastery)} · {skill.mastery.attempts}{" "}
            {skill.mastery.attempts === 1 ? "answer" : "answers"}
          </span>
        )}
      </div>

      {skill.summary && <p className="mt-3 text-sm text-stone-600 dark:text-stone-300">{skill.summary}</p>}

      <div className="mt-4">
        {history.isPending && <Loading what="history" />}
        {history.error && (
          <p className="text-sm text-stone-500 dark:text-stone-400">
            The history for this skill couldn&rsquo;t be loaded.
          </p>
        )}
        {history.data && <MasteryChart points={history.data} />}
      </div>

      <Related label="Built on" ids={skill.requires} byId={byId} onFocus={onFocus} empty="Nothing in the map." />
      <Related label="Unlocks" ids={unlocks.map((s) => s.id)} byId={byId} onFocus={onFocus} empty="Nothing yet." />

      <div className="mt-5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
          Items
        </h4>
        {items.isPending && <Loading what="items" />}
        {items.error && (
          <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
            The items for this skill couldn&rsquo;t be loaded.
          </p>
        )}
        {items.data?.length === 0 && (
          <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
            No items drill this skill yet.
          </p>
        )}
        {items.data && items.data.length > 0 && <ItemList items={items.data} />}
      </div>

      <div className="mt-5 flex items-center gap-4">
        <Link to={`/practice?skill=${encodeURIComponent(skill.id)}`} className={primaryButton}>
          Practice
        </Link>
        {skill.source && (
          <span className="text-xs text-stone-500 dark:text-stone-400">{skill.source}</span>
        )}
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
      <h4 className="text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
        {label}
      </h4>
      {ids.length === 0 ? (
        <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">{empty}</p>
      ) : (
        <ul className="mt-1.5 space-y-1">
          {ids.map((id) => {
            const s = byId.get(id);
            if (!s) return null;
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={(e) => !isSecondClick(e) && onFocus(id)}
                  className="flex w-full items-center gap-2 text-left text-sm hover:underline"
                >
                  <Dot status={s.mastery.status} size={7} />
                  <span lang={langOf(s.title)} className="truncate">
                    {s.title}
                  </span>
                  <span className="ml-auto shrink-0 text-xs text-stone-500 dark:text-stone-400">
                    {statusText(s.mastery)}
                  </span>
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
            aria-hidden="true"
            className={
              it.record.lastCorrect === false
                ? "text-red-700 dark:text-red-400"
                : it.record.lastCorrect
                  ? "text-green-700 dark:text-green-400"
                  : "text-stone-400 dark:text-stone-500"
            }
          >
            {it.record.lastCorrect === null ? "○" : it.record.lastCorrect ? "✓" : "✕"}
          </span>
          <span className="sr-only">
            {it.record.lastCorrect === null
              ? "Not tried:"
              : it.record.lastCorrect
                ? "Last answered right:"
                : "Last answered wrong:"}
          </span>
          <span lang={langOf(it.text)} className="min-w-0 truncate" title={it.text}>
            {it.text}
          </span>
          {it.record.attempts > 0 && (
            <span className="ml-auto shrink-0 text-xs tabular-nums text-stone-500 dark:text-stone-400">
              {it.record.correct}/{it.record.attempts}
              <span className="sr-only"> right</span>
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
  // By chapter rather than by label: every book has a Lesson 1.
  const groups: { chapterId: number | null; label: string; skills: Skill[] }[] = [];
  for (const s of skills) {
    let g = groups.find((x) => x.chapterId === s.chapterId);
    if (!g) groups.push((g = { chapterId: s.chapterId, label: lessonLabel(s), skills: [] }));
    g.skills.push(s);
  }
  return (
    <section className="mt-14">
      <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
        All skills
      </h2>
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 md:grid-cols-2">
        {groups.map((g) => (
          <div key={g.chapterId ?? "none"}>
            <h3 className="mb-1.5 text-sm font-medium text-stone-700 dark:text-stone-300">{g.label}</h3>
            <ul className="divide-y divide-stone-100 dark:divide-stone-800/70">
              {g.skills.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-pressed={selected === s.id}
                    onClick={(e) => !isSecondClick(e) && onFocus(s.id)}
                    className={`flex w-full items-center gap-2.5 rounded px-1 py-1.5 text-left text-sm hover:bg-stone-100 dark:hover:bg-stone-900 ${
                      selected === s.id ? "font-medium" : ""
                    }`}
                  >
                    <Dot status={s.mastery.status} size={7} />
                    <span lang={langOf(s.title)} className="sm:truncate">
                      {s.title}
                    </span>
                    <span className="ml-auto shrink-0 text-xs text-stone-500 dark:text-stone-400">
                      {KIND_LABEL[s.kind]}
                    </span>
                    <span className="w-24 shrink-0 text-right text-xs tabular-nums text-stone-500 dark:text-stone-400">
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
