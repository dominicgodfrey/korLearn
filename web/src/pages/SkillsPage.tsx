import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import { Link, useNavigationType, useSearchParams } from "react-router";

import { api, type Skill } from "../api";
import { ErrorBox, Loading, Page } from "../components/Page";
import { rowId, SkillList } from "../components/SkillList";
import { lessonLabel } from "../skillUi";

/**
 * Every pattern and word set, lesson by lesson, and how each is going. A row
 * opens to what it rests on and what uses it. `?focus=` names the open one, so
 * a link from anywhere lands on it.
 */
export function SkillsPage() {
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const [params, setParams] = useSearchParams();
  const open = params.get("focus");

  // By lesson rather than by label: every book has a Lesson 1.
  const groups = useMemo(() => {
    const byLesson = new Map<number | null, Skill[]>();
    for (const s of map.data?.skills ?? []) {
      byLesson.set(s.chapterId, [...(byLesson.get(s.chapterId) ?? []), s]);
    }
    return [...byLesson.values()];
  }, [map.data]);

  // A link brings its skill into view and puts focus on it. Opening a row by
  // hand does not, and neither does coming back, whose place on the page is
  // restored.
  const navigation = useNavigationType();
  const byHand = useRef(navigation === "POP" ? open : null);
  const loaded = map.data !== undefined;
  useEffect(() => {
    if (!loaded || open === null || byHand.current === open) return;
    byHand.current = open;
    const row = document.getElementById(rowId(open));
    row?.scrollIntoView({ block: "start" });
    row?.focus({ preventScroll: true });
  }, [loaded, open]);

  return (
    <Page title="All patterns and words">
      <Link to="/progress" className="flex min-h-11 items-center gap-1 self-start text-quiet hover:underline">
        <span aria-hidden="true">←</span> Progress
      </Link>
      <h1 className="text-4xl font-semibold leading-tight tracking-tight">All patterns and words</h1>

      {map.error && (
        <div className="mt-6">
          <ErrorBox error={map.error} title="Your patterns and words couldn’t be loaded" />
        </div>
      )}
      {map.isPending && (
        <div className="mt-6">
          <Loading />
        </div>
      )}
      {map.data?.skills.length === 0 && (
        <p className="mt-6 text-quiet">
          Nothing to show yet. Patterns and words appear here once lessons that come with a skill
          map are added to korLearn&rsquo;s content folder and korLearn is restarted.
        </p>
      )}

      {groups.map((skills) => (
        <section key={skills[0]!.chapterId ?? "none"} className="mt-9">
          <h2 className="mb-2 text-xl font-semibold">{lessonLabel(skills[0]!)}</h2>
          <SkillList
            rows={skills}
            map={map.data!}
            open={open}
            onOpen={(id) => {
              byHand.current = id;
              setParams(id === null ? {} : { focus: id }, { replace: true, preventScrollReset: true });
            }}
          />
        </section>
      ))}
    </Page>
  );
}
