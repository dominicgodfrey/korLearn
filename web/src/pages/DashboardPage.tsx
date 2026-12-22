import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api, type CanItem } from "../api";
import { calendarStart, isoDay, PracticeDays } from "../components/Charts";
import { ErrorBox, Loading, mainButton, Mixed, Page, quietButton } from "../components/Page";
import { SkillList } from "../components/SkillList";
import { gaps } from "../skillUi";
import { hasHangul } from "../study";

/** How far back "lately" goes, in weeks. */
const WEEKS = 4;
/** Words shown before asking for the rest. */
const HANDFUL = 6;
/** More than this many things to fix is a list to feel bad about, not a plan. */
const GAPS = 3;

/**
 * Progress: what you can do now, what is worth fixing next and why, and the
 * days you practiced. In words and counts; there is no score to chase here.
 */
export function DashboardPage() {
  const from = isoDay(calendarStart(WEEKS));
  const can = useQuery({ queryKey: ["can"], queryFn: api.can });
  const map = useQuery({ queryKey: ["skills"], queryFn: api.skills });
  const calendar = useQuery({ queryKey: ["calendar", from], queryFn: () => api.calendar(from) });

  // The gap that is open: the first, until one is pressed. null is none.
  const [open, setOpen] = useState<string | null | undefined>(undefined);

  const error = can.error ?? map.error ?? calendar.error;
  // Shown together, so nothing already being read is pushed down.
  const ready = can.data && map.data && calendar.data;
  const abilities = can.data && [
    { name: "Read", items: can.data.read },
    { name: "Write", items: can.data.write },
    { name: "Say", items: can.data.say },
    { name: "Hear", items: can.data.hear },
  ];
  const nothing = abilities?.every((a) => a.items.length === 0);
  const worst = map.data ? gaps(map.data).slice(0, GAPS) : [];
  const tried = map.data?.skills.some((s) => s.mastery.attempts > 0) || calendar.data?.length !== 0;

  if (ready && nothing && !tried) return <Fresh />;

  return (
    <Page title="Progress">
      <h1 className="text-4xl font-semibold leading-tight tracking-tight">You can now</h1>

      {error && (
        <div className="mt-6">
          <ErrorBox error={error} title="Progress couldn't be loaded" />
        </div>
      )}
      {!error && !ready && (
        <div className="mt-6">
          <Loading what="progress" />
        </div>
      )}

      {ready && (
        <>
          {nothing ? (
            <p className="mt-4 text-quiet">Words and patterns show up here once you get them right on the first try.</p>
          ) : (
            <dl className="mt-4 border-b border-line">
              {abilities!.map((a) => a.items.length > 0 && <Ability key={a.name} {...a} />)}
            </dl>
          )}

          <h2 className="mt-9 text-xl font-semibold">Worth fixing next</h2>
          {worst.length === 0 ? (
            <p className="mt-2 text-quiet">Nothing right now.</p>
          ) : (
            <div className="mt-3">
              <SkillList
                gaps
                rows={worst}
                map={map.data!}
                open={open === undefined ? worst[0]!.id : open}
                onOpen={setOpen}
              />
            </div>
          )}
          <Link to="/skills" className={`${quietButton} -ml-1 mt-2 self-start`}>
            All patterns and words
          </Link>

          <h2 className="mb-2 mt-9 text-xl font-semibold">Lately</h2>
          <PracticeDays days={calendar.data!} weeks={WEEKS} />
        </>
      )}
    </Page>
  );
}

/** One thing you can do, as the words and patterns you can do it with. */
function Ability({ name, items }: { name: string; items: CanItem[] }) {
  const [all, setAll] = useState(false);
  const fresh = items.filter((i) => i.new).length;
  const shown = all ? items : items.slice(0, HANDFUL);
  return (
    <div className="grid grid-cols-[4rem_1fr] items-baseline border-t border-line py-3">
      <dt className="text-quiet">{name}</dt>
      <dd>
        <ul className="flex flex-wrap items-baseline gap-x-5 gap-y-1 text-2xl font-medium leading-snug">
          {shown.map((i) => (
            // A name in English gives way to the Korean around it.
            <li key={i.text} className={hasHangul(i.text) ? undefined : "text-lg"}>
              <Mixed>{i.text}</Mixed>
            </li>
          ))}
        </ul>
        {(fresh > 0 || items.length > HANDFUL) && (
          <p className="flex flex-wrap items-center gap-x-4 text-sm text-quiet">
            {fresh > 0 && <span className="py-1">{fresh} new today</span>}
            {items.length > HANDFUL && (
              <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={quietButton}>
                {all ? "Show fewer" : `Show all ${items.length}`}
              </button>
            )}
          </p>
        )}
      </dd>
    </div>
  );
}

/** Before any practice: where to start, instead of empty lists. */
function Fresh() {
  const chapters = useQuery({ queryKey: ["chapters"], queryFn: api.chapters });
  const first = chapters.data?.[0];
  return (
    <Page title="Progress">
      <h1 className="text-4xl font-semibold leading-tight tracking-tight">Progress</h1>
      {chapters.data && !first && <p className="mt-4 text-quiet">No lessons yet.</p>}
      {first && (
        <>
          <p className="mt-4 text-lg">
            Nothing studied yet. Start with <Mixed>{first.title}</Mixed> and your progress will show up here.
          </p>
          <Link to={`/chapters/${first.id}`} className={`${mainButton} mt-8`}>
            Start
          </Link>
        </>
      )}
    </Page>
  );
}
