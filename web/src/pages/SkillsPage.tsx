import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type Finding, type Skill, type SkillItem, type SkillStatus } from "../api";
import { pct } from "../components/Charts";
import { ErrorBox, Loading, Page } from "../components/Page";

const STATUS_STYLE: Record<SkillStatus, string> = {
  solid: "border-emerald-400 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-950",
  shaky: "border-amber-400 bg-amber-50 dark:border-amber-700 dark:bg-amber-950",
  weak: "border-red-400 bg-red-50 dark:border-red-800 dark:bg-red-950",
  untested: "border-stone-300 bg-white dark:border-stone-700 dark:bg-stone-900",
};

const KIND_LABEL: Record<Skill["kind"], string> = {
  grammar: "Grammar",
  form: "Forms",
  vocab: "Vocabulary",
  listening: "Listening",
};

/**
 * The skill map: every skill by the lesson that teaches it, colored by
 * mastery, with the diagnosis on top. The diagnosis is the point of the page —
 * the map is there so you can see why it says what it says.
 */
export function SkillsPage() {
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const [selected, setSelected] = useState<string | null>(null);

  const byId = new Map((map.data?.skills ?? []).map((s) => [s.id, s]));

  return (
    <Page>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Skills</h1>
      <p className="mb-6 text-sm text-stone-500">
        Every pattern, form and word set, and what each one is built on. A miss counts against
        every skill the item needs, weighted toward whichever looks weaker, so weak spots point
        upstream to the thing that is actually missing.
      </p>

      {map.error && <ErrorBox error={map.error} />}
      {map.isPending && <Loading what="skills" />}

      {map.data && map.data.skills.length === 0 && (
        <p className="text-sm text-stone-500">
          No skill map loaded. Add a <code>skills.json</code> next to your lessons.
        </p>
      )}

      {map.data && map.data.skills.length > 0 && (
        <>
          <Diagnosis findings={map.data.diagnosis} byId={byId} onPick={setSelected} />
          {selected && byId.get(selected) && (
            <SkillDetail
              skill={byId.get(selected)!}
              all={map.data.skills}
              onPick={setSelected}
              onClose={() => setSelected(null)}
            />
          )}
          <SkillGrid skills={map.data.skills} selected={selected} onPick={setSelected} />
        </>
      )}
    </Page>
  );
}

function Diagnosis({
  findings,
  byId,
  onPick,
}: {
  findings: Finding[];
  byId: Map<string, Skill>;
  onPick: (id: string) => void;
}) {
  const title = (id: string) => byId.get(id)?.title ?? id;
  return (
    <section className="mb-8">
      <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
        Work on next
      </h2>
      {findings.length === 0 ? (
        <p className="text-sm text-stone-500">
          Nothing flagged. Weak spots appear here once a skill has a few misses behind it.
        </p>
      ) : (
        <ol className="space-y-2">
          {findings.slice(0, 8).map((f) => (
            <li
              key={f.kind + f.skill.skill}
              className={`rounded-md border px-4 py-3 text-sm ${STATUS_STYLE[f.skill.status]}`}
            >
              <button className="font-medium hover:underline" onClick={() => onPick(f.skill.skill)}>
                {title(f.skill.skill)}
              </button>
              <span className="ml-2 text-xs text-stone-500">
                {f.kind === "probe"
                  ? "never practised"
                  : `${pct(f.skill.mastery)} over ${f.skill.attempts} attempt${f.skill.attempts === 1 ? "" : "s"}`}
              </span>
              <p className="mt-1 text-stone-600 dark:text-stone-300">
                {f.kind === "probe"
                  ? "Untested, and it sits under skills you are missing. A few items here will show whether it is the cause."
                  : f.explains.length > 0
                    ? `Likely cause of trouble with ${f.explains.map(title).join(", ")}.`
                    : "Weak on its own; what it builds on looks fine."}
              </p>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function SkillGrid({
  skills,
  selected,
  onPick,
}: {
  skills: Skill[];
  selected: string | null;
  onPick: (id: string) => void;
}) {
  // Group by lesson, keeping server order (teaching order).
  const lessons: { key: string; label: string; chapterId: number | null; skills: Skill[] }[] = [];
  for (const s of skills) {
    const key = s.chapterId == null ? "none" : String(s.chapterId);
    let group = lessons.find((l) => l.key === key);
    if (!group) {
      group = {
        key,
        label: s.chapterId == null ? "Across lessons" : `${s.book} · Lesson ${s.lessonNo}`,
        chapterId: s.chapterId,
        skills: [],
      };
      lessons.push(group);
    }
    group.skills.push(s);
  }

  return (
    <section className="space-y-6">
      {lessons.map((l) => (
        <div key={l.key}>
          <h2 className="mb-2 text-sm font-semibold text-stone-600 dark:text-stone-300">
            {l.chapterId != null ? (
              <Link to={`/chapters/${l.chapterId}`} className="hover:underline">
                {l.label}
              </Link>
            ) : (
              l.label
            )}
          </h2>
          {(["grammar", "form", "vocab", "listening"] as const).map((kind) => {
            const group = l.skills.filter((s) => s.kind === kind);
            if (group.length === 0) return null;
            return (
              <div key={kind} className="mb-2 flex flex-wrap items-baseline gap-2">
                <span className="w-24 shrink-0 text-xs uppercase tracking-wide text-stone-500">
                  {KIND_LABEL[kind]}
                </span>
                {group.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => onPick(s.id)}
                    title={`${s.mastery.status} · ${pct(s.mastery.mastery)}`}
                    className={`font-korean rounded border px-2 py-0.5 text-sm ${STATUS_STYLE[s.mastery.status]} ${
                      selected === s.id ? "ring-2 ring-stone-500" : ""
                    }`}
                  >
                    {s.title}
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function SkillDetail({
  skill,
  all,
  onPick,
  onClose,
}: {
  skill: Skill;
  all: Skill[];
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const items = useQuery({
    queryKey: ["skillItems", skill.id],
    queryFn: () => api.skillItems(skill.id),
  });
  const title = (id: string) => all.find((s) => s.id === id)?.title ?? id;
  const usedBy = all.filter((s) => s.requires.includes(skill.id));

  return (
    <section className="mb-8 rounded-md border border-stone-300 px-4 py-3 text-sm dark:border-stone-700">
      <div className="flex items-baseline gap-2">
        <h2 className="font-korean text-lg font-medium">{skill.title}</h2>
        <span className="text-xs text-stone-500">
          {skill.mastery.status} · {pct(skill.mastery.mastery)} · {skill.mastery.attempts} attempts
        </span>
        <button className="ml-auto text-xs text-stone-500 hover:underline" onClick={onClose}>
          close
        </button>
      </div>
      {skill.summary && <p className="mt-1 text-stone-600 dark:text-stone-300">{skill.summary}</p>}
      {skill.source && <p className="mt-1 text-xs text-stone-500">Source: {skill.source}</p>}
      <Links label="Built on" ids={skill.requires} title={title} onPick={onPick} />
      <Links label="Needed by" ids={usedBy.map((s) => s.id)} title={title} onPick={onPick} />
      <div className="mt-3">
        <span className="text-xs uppercase tracking-wide text-stone-500">Practice</span>
        {items.isPending && <Loading what="items" />}
        {items.data && items.data.length === 0 && (
          <p className="text-stone-500">No study items are tagged with this skill yet.</p>
        )}
        {items.data && items.data.length > 0 && <ItemList items={items.data} />}
      </div>
    </section>
  );
}

function Links({
  label,
  ids,
  title,
  onPick,
}: {
  label: string;
  ids: string[];
  title: (id: string) => string;
  onPick: (id: string) => void;
}) {
  if (ids.length === 0) return null;
  return (
    <p className="mt-2">
      <span className="mr-2 text-xs uppercase tracking-wide text-stone-500">{label}</span>
      {ids.map((id, i) => (
        <span key={id}>
          {i > 0 && ", "}
          <button className="font-korean hover:underline" onClick={() => onPick(id)}>
            {title(id)}
          </button>
        </span>
      ))}
    </p>
  );
}

const ITEM_ROUTE: Record<SkillItem["itemType"], string> = {
  vocab: "learn",
  exercise: "grammar",
  passage_question: "comprehension",
};

function ItemList({ items }: { items: SkillItem[] }) {
  return (
    <ul className="mt-1 space-y-1">
      {items.slice(0, 12).map((it) => (
        <li key={it.itemType + it.itemId} className="flex items-baseline gap-2">
          <span className="font-korean">{it.text}</span>
          {!it.primary && <span className="text-xs text-stone-400">(supporting)</span>}
          <Link
            to={`/chapters/${it.chapterId}/${ITEM_ROUTE[it.itemType]}`}
            className="ml-auto text-xs text-stone-500 hover:underline"
          >
            open
          </Link>
        </li>
      ))}
      {items.length > 12 && <li className="text-xs text-stone-500">and {items.length - 12} more</li>}
    </ul>
  );
}
