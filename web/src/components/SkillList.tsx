import { useQuery } from "@tanstack/react-query";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";

import { api, type Skill, type SkillMap } from "../api";
import { practiceCards } from "../place";
import { chainOf, factText, statusText, triesText } from "../skillUi";
import { findRun } from "../study";
import { Icon } from "./Icon";
import { useSpeech } from "../speech";
import { mainButton, Mixed } from "./Page";

/** The lists show this many skills that use one, and say how many more there are. */
const USED_IN_MAX = 4;

/**
 * Skills as a plain list, each opening in place to why it stands where it does
 * and one button that does something about it. One is open at a time, so there
 * is one main button on the screen.
 *
 * On Progress the row is a gap and says the fact about it; in the list of
 * everything it says how the skill is going, and the fact waits inside.
 */
export function SkillList({
  rows,
  map,
  open,
  onOpen,
  gaps = false,
}: {
  rows: Skill[];
  map: SkillMap;
  /** Id of the open skill. */
  open: string | null;
  onOpen: (id: string | null) => void;
  gaps?: boolean;
}) {
  // Opening one closes another, which may be above it. What was pressed stays
  // where it was on the screen.
  const pressed = useRef<{ button: HTMLElement; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!pressed.current) return;
    const { button, top } = pressed.current;
    pressed.current = null;
    window.scrollBy({ top: button.getBoundingClientRect().top - top, behavior: "instant" });
  }, [open]);
  const id = useId();

  return (
    <ul className="border-t border-line [overflow-anchor:none]">
      {rows.map((s) => {
        const isOpen = open === s.id;
        return (
          <li key={s.id} className="border-b border-line">
            <button
              type="button"
              id={rowId(s.id)}
              aria-expanded={isOpen}
              aria-controls={`${id}-${s.id}`}
              onClick={(e) => {
                const button = e.currentTarget;
                pressed.current = { button, top: button.getBoundingClientRect().top };
                onOpen(isOpen ? null : s.id);
              }}
              className={`group flex w-full scroll-mt-6 items-center gap-4 text-left ${gaps ? "min-h-20 py-3" : "min-h-14 py-2"}`}
            >
              <span className={`min-w-0 grow ${gaps ? "" : "flex flex-wrap items-baseline justify-between gap-x-4"}`}>
                <span className={`block text-lg decoration-1 underline-offset-[5px] group-hover:underline ${gaps || isOpen ? "font-semibold" : ""}`}>
                  <Mixed>{s.title}</Mixed>
                </span>
                {gaps ? (
                  <span className="block text-quiet">{factText(s, map.skills)}</span>
                ) : (
                  <span className={`text-sm ${s.mastery.status === "weak" ? "text-bad" : "text-quiet"}`}>
                    {statusText(s.mastery)}
                  </span>
                )}
              </span>
              <Icon d="M6 9l6 6 6-6" className={`text-quiet transition-transform ${isOpen ? "rotate-180" : ""}`} />
            </button>
            <div id={`${id}-${s.id}`} hidden={!isOpen}>
              {isOpen && <Detail skill={s} map={map} gap={gaps} />}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/** The id of a skill's row, so a link to the skill can bring it into view. */
export const rowId = (skill: string) => `skill-${skill}`;

function Detail({ skill: s, map, gap }: { skill: Skill; map: SkillMap; gap: boolean }) {
  return (
    <div className="pb-6">
      {s.summary && (
        <p>
          <Mixed>{s.summary}</Mixed>
        </p>
      )}
      {!gap && s.mastery.attempts > 0 && <p className="text-quiet">{factText(s, map.skills)}</p>}
      {s.kind === "vocab" ? <MissedWords skill={s} /> : <Chain skill={s} map={map} />}
      <PracticeLink skill={s} gap={gap} />
    </div>
  );
}

/**
 * Why, in writing: what the skill rests on and how that is going, the skill
 * itself, and what uses it. Read from the top it is the order to learn it in.
 */
function Chain({ skill, map }: { skill: Skill; map: SkillMap }) {
  const { restsOn, usedIn: users, start } = chainOf(skill, map);
  if (restsOn.length === 0 && users.length === 0) return null;
  const more = users.length - USED_IN_MAX;
  return (
    <ol className="mt-3">
      {restsOn.map((s, i) => (
        <Rung key={s.id} label={s.id === start ? "Start here" : i === 0 || restsOn[i - 1]!.id === start ? "Rests on" : ""} here={s.id === start}>
          <Other skill={s} />
        </Rung>
      ))}
      <Rung label={skill.id === start ? "Start here" : "This one"} here={skill.id === start}>
        <span className="font-semibold">
          <Mixed>{skill.title}</Mixed>
        </span>
      </Rung>
      {users.slice(0, USED_IN_MAX).map((s, i) => (
        <Rung key={s.id} label={i === 0 ? "Used in" : ""}>
          <Other skill={s} />
        </Rung>
      ))}
      {more > 0 && <Rung label="">and {more} more</Rung>}
    </ol>
  );
}

/** One step of the chain: a label, a dot on the line, and what it is. */
function Rung({ label, here = false, children }: { label: string; here?: boolean; children: ReactNode }) {
  return (
    <li className="relative grid min-h-11 grid-cols-[4.75rem_9px_1fr] gap-3.5 py-2 not-last:before:absolute not-last:before:left-[calc(4.75rem+0.875rem+4px)] not-last:before:top-5 not-last:before:h-full not-last:before:w-px not-last:before:bg-edge">
      <span className={`pt-0.5 text-sm ${here ? "text-ink" : "text-quiet"}`}>{label}</span>
      <span
        aria-hidden="true"
        className={`relative mt-2 h-[9px] w-[9px] rounded-full border-[1.5px] ${
          here ? "border-ink bg-ink shadow-[0_0_0_4px_var(--paper),0_0_0_5px_var(--ink)]" : "border-edge bg-paper"
        }`}
      />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** Another skill in the chain, with how it is going, leading to its own. */
function Other({ skill: s }: { skill: Skill }) {
  return (
    <>
      <Link
        to={`/skills?focus=${encodeURIComponent(s.id)}`}
        preventScrollReset
        className="underline decoration-bar decoration-1 underline-offset-[5px] hover:decoration-ink"
      >
        <Mixed>{s.title}</Mixed>
      </Link>
      <span className="text-quiet">, {triesText(s.mastery)}</span>
    </>
  );
}

/** For a set of words, which of them went wrong the last time says more than a chain. */
function MissedWords({ skill }: { skill: Skill }) {
  const items = useQuery({
    queryKey: ["skillItems", skill.id],
    queryFn: () => api.skillItems(skill.id),
    enabled: skill.mastery.misses > 0,
  });
  if (skill.mastery.misses === 0) return null;
  const missed = items.data?.filter((i) => i.itemType === "vocab" && i.record.lastCorrect === false);
  if (items.error || missed?.length === 0) return null;
  return (
    <div className="mt-3 min-h-[3.75rem]">
      {missed && (
        <>
          <p className="text-sm text-quiet">Missed last time</p>
          <ul lang="ko" className="flex flex-wrap gap-x-5 gap-y-1 text-xl font-medium">
            {missed.map((i) => (
              <li key={i.itemId}>{i.text}</li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/**
 * Into practice for one skill. The count is of the session it would start, so
 * it is asked for rather than promised; one left part way is a different
 * length by now, and gets no number.
 */
function PracticeLink({ skill, gap }: { skill: Skill; gap: boolean }) {
  const speech = useSpeech();
  const count = useQuery({
    queryKey: ["practiceCount", skill.id, speech.available],
    queryFn: async () => {
      if (await findRun({ mode: "skill_practice", skill: skill.id })) return null;
      return practiceCards((await api.practice(skill.id, speech.available)).steps).length;
    },
    enabled: speech.known && skill.items > 0,
  });
  if (skill.items === 0 || count.data === 0) {
    return <p className="mt-4 text-quiet">There&rsquo;s nothing to practice for this yet.</p>;
  }
  return (
    <Link to={`/practice?skill=${encodeURIComponent(skill.id)}`} className={`${mainButton} mt-4`}>
      {gap ? "Fix this" : "Practice this"}
      {count.data ? `, ${count.data} ${count.data === 1 ? "question" : "questions"}` : ""}
    </Link>
  );
}
