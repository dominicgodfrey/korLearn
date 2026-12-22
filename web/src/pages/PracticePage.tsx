import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { acceptedForms, spokenText } from "../answers";
import {
  api,
  isNotFound,
  type Exercise,
  type PracticeItem,
  type PracticeStep,
  type SkillMastery,
} from "../api";
import { PickedUpNote, SpeakButton, useSpeech } from "../components/Module";
import {
  BackLink,
  DocTitle,
  ErrorBox,
  Loading,
  Page,
  primaryButton,
  SaveError,
  secondaryButton,
  StepButton,
} from "../components/Page";
import { canAsk, PromptExtras } from "../components/PromptExtras";
import { missLead, TypedAnswer } from "../components/TypedAnswer";
import { REASON_LABEL, STATUS_COLOR, STATUS_LABEL, pctText, statusText } from "../skillUi";
import { isSecondClick, useStep } from "../step";
import {
  practiceCards,
  practiceKey,
  restorePractice,
  type Mark,
  type PracticeCard,
  type PracticePlace,
} from "../place";
import { findRun, langOf, refreshProgress, useLine, useStopwatch, type Pickup } from "../study";
import { Matching } from "./GrammarPage";

/** A session to run: its steps, and the saved place it goes on from, if any. */
interface Plan {
  steps: PracticeStep[];
  saved: Pickup<PracticePlace>["saved"];
}

/** The session left part way, its items read again, or a new one. */
async function planSession(skill: string | undefined, audio: boolean): Promise<Plan> {
  const saved = await findRun<PracticePlace>({ mode: "skill_practice", skill });
  const kept = saved && restorePractice(saved.state, await liveItems(saved.state, audio));
  if (kept) {
    const state = placeOf(kept.steps, kept.marks);
    return { steps: kept.steps, saved: { sessionId: saved.sessionId, state } };
  }
  return { steps: (await api.practice(skill, audio)).steps, saved: null };
}

/** What can drill each step of a saved session now; nothing, for a skill gone since. */
function liveItems({ steps }: PracticePlace, audio: boolean): Promise<PracticeItem[][]> {
  return Promise.all(
    steps.map(async ({ skill }) => {
      try {
        return (await api.skillPractice(skill)).filter((i) => canAsk(i.payload, audio));
      } catch (e) {
        if (isNotFound(e)) return [];
        throw e;
      }
    }),
  );
}

function placeOf(steps: PracticeStep[], marks: Mark[]): PracticePlace {
  return {
    steps: steps.map(({ items: _, ...step }) => step),
    items: practiceCards(steps).map(practiceKey),
    marks,
  };
}

/**
 * Targeted practice. Without ?skill= it drills the diagnosis: root causes
 * first, then a couple of the skills each one explains, so the session ends
 * on whether fixing the root helped. With ?skill= it drills toward that skill,
 * its shaky prerequisites first.
 *
 * Items come from every lesson, so the session belongs to no chapter. One left
 * part way is picked up at its next question, each skill's on its own.
 */
export function PracticePage() {
  const [params] = useSearchParams();
  const skill = params.get("skill") ?? undefined;
  // Each round is its own plan: "Another round" asks for a fresh one rather
  // than replaying the snapshot just finished.
  // So does pressing Practice in the header, which leads to this same address.
  const { key: visit } = useLocation();
  const [again, setAgain] = useState(0);
  const round = `${visit}:${again}`;
  // Planned knowing whether anything can be heard, so listening drills never
  // take the place of items that can be asked.
  const speech = useSpeech();
  const plan = useQuery({
    queryKey: ["practice", skill ?? "", round, speech.available],
    queryFn: () => planSession(skill, speech.available),
    enabled: speech.known,
    // A plan is a snapshot of the diagnosis at the moment you start; it must
    // not re-plan under you as your answers change the estimates.
    staleTime: Infinity,
    gcTime: 0,
  });
  // Which plan was started, so a new ?skill= or a new round shows its intro
  // instead of carrying "started" over and dropping into a session unseen.
  const planKey = `${skill ?? ""}:${round}`;
  // The steps are kept as they were when it started, so audio coming or going
  // mid-run cannot shift the items under the one on screen.
  const [run, setRun] = useState<(Plan & { key: string }) | null>(null);
  const started = run?.key === planKey;
  // A session picked up was started already, so it goes straight to its question.
  if (!started && plan.data?.saved) setRun({ ...plan.data, key: planKey });

  if (isNotFound(plan.error)) {
    return (
      <Page title="Skill not found">
        <h1 className="text-2xl font-semibold tracking-tight">Skill not found</h1>
        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
          There&rsquo;s no skill at this address to practice.
        </p>
        <Link to="/skills" className={`${primaryButton} mt-5`}>
          See your skills
        </Link>
      </Page>
    );
  }

  return (
    <Page>
      {!started && plan.isPending && (
        <>
          <DocTitle page="Practice" />
          <Loading what="your practice session" />
        </>
      )}
      {!started && plan.error && (
        <>
          <DocTitle page="Practice" />
          <ErrorBox error={plan.error} title="Your practice session couldn't be planned" />
        </>
      )}
      {started ? (
        <Run
          key={planKey}
          steps={run.steps}
          saved={run.saved}
          skill={skill}
          onAgain={() => setAgain((n) => n + 1)}
        />
      ) : (
        plan.data && (
          <Intro
            steps={plan.data.steps}
            focused={!!skill}
            onStart={() => setRun({ ...plan.data, key: planKey })}
          />
        )
      )}
    </Page>
  );
}

function StatusDot({ status, size = 8 }: { status: SkillMastery["status"]; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="inline-block shrink-0 rounded-full"
      style={{ width: size, height: size, background: STATUS_COLOR[status] }}
    />
  );
}

function Intro({
  steps,
  focused,
  onStart,
}: {
  steps: PracticeStep[];
  focused: boolean;
  onStart: () => void;
}) {
  const total = steps.reduce((n, s) => n + s.items.length, 0);
  const target = steps[steps.length - 1];
  if (!target) {
    return (
      <>
        <DocTitle page="Practice" />
        <h1 className="text-2xl font-semibold tracking-tight">Practice</h1>
        <p className="mt-3 text-sm text-stone-500 dark:text-stone-400">
          {focused
            ? "There's nothing to drill for this skill yet."
            : "Nothing is flagged, so there's nothing targeted to practice yet. Work through a lesson's grammar module, and weak spots will show up here."}
        </p>
        <Link to="/skills" className={`${secondaryButton} mt-6`}>
          See your skills
        </Link>
      </>
    );
  }
  const heading = focused ? target.title : "Fix the roots first";
  return (
    <>
      <DocTitle page={focused ? `Practice: ${target.title}` : "Practice"} />
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-sm text-stone-500 dark:text-stone-400">
          {focused ? "Focused practice" : "Your weak spots"}
        </p>
        <BackLink to="/skills">Skills</BackLink>
      </div>
      <h1 lang={langOf(heading)} className="mt-1 text-2xl font-semibold tracking-tight">
        {heading}
      </h1>
      <p className="mt-2 text-sm text-stone-600 dark:text-stone-300">
        {total} {total === 1 ? "item" : "items"}, in this order. Foundations come first, because a
        miss there makes every later step look worse than it is.
      </p>

      <ol className="mt-6 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
        {steps.map((s, i) => (
          <li key={s.skill} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5 sm:flex-nowrap">
            <span className="w-5 text-xs tabular-nums text-stone-500 dark:text-stone-400">
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {REASON_LABEL[s.reason] ?? s.reason}
              </p>
              <p lang={langOf(s.title)} className="font-medium sm:truncate">
                {s.title}
              </p>
            </div>
            <span className="order-last flex w-full shrink-0 items-center gap-2 pl-9 text-sm sm:order-none sm:w-auto sm:pl-0 text-stone-500 dark:text-stone-400">
              <StatusDot status={s.mastery.status} />
              {statusText(s.mastery)}
            </span>
            <span className="w-14 shrink-0 text-right text-xs tabular-nums text-stone-500 dark:text-stone-400">
              {s.items.length} {s.items.length === 1 ? "item" : "items"}
            </span>
          </li>
        ))}
      </ol>

      <StepButton top onStep={onStart} className="mt-6">
        Start
      </StepButton>
    </>
  );
}

function Run({
  steps,
  saved,
  skill,
  onAgain,
}: Plan & {
  skill: string | undefined;
  /** Shows a new session, once this one is finished or given up. */
  onAgain: () => void;
}) {
  const run = useLine(
    { mode: "skill_practice", skill },
    { saved, restart: onAgain },
    practiceCards(steps),
    { keyOf: practiceKey, extra: { steps: placeOf(steps, []).steps } },
  );
  const { items: cards, index: i, error } = run;
  const clock = useStopwatch();

  if (i >= cards.length) {
    return (
      <Done
        steps={steps}
        cards={cards}
        results={run.marks}
        finish={run.finish}
        error={error}
        onAgain={onAgain}
      />
    );
  }

  const { step, item } = cards[i]!;
  const s = steps[step]!;

  const answer = (correct: boolean, typed: string, graderSaid: boolean) => {
    run.answer({
      itemType: item.itemType,
      itemId: item.itemId,
      stage: item.kind === "matching" ? "mc" : "typed",
      correct,
      originalCorrect: graderSaid,
      userAnswer: typed,
      elapsedMs: clock.elapsed(),
    });
    clock.reset();
  };

  return (
    <>
      <DocTitle page="Practice" />
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Practice</h1>
        <BackLink to="/skills">Skills</BackLink>
      </div>
      {/* The count under it says the same thing in words. */}
      <div
        aria-hidden="true"
        className="mt-2 h-1 overflow-hidden rounded bg-stone-200 dark:bg-stone-800"
      >
        <div
          className="h-full bg-stone-600 transition-[width] duration-300 dark:bg-stone-400"
          style={{ width: `${(i / cards.length) * 100}%` }}
        />
      </div>
      <p className="mt-1 text-xs tabular-nums text-stone-500 dark:text-stone-400">
        {i + 1} of {cards.length}
        <PickedUpNote run={run.pickedUp} />
      </p>
      <SaveError error={error} className="mt-3" />
      <StepTrack steps={steps} current={step} />

      <div className="mt-6 rounded-xl border border-stone-200 bg-white p-6 dark:border-stone-800 dark:bg-stone-900">
        <div className="mb-5 flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-stone-400">
          <StatusDot status={s.mastery.status} size={6} />
          <span>{REASON_LABEL[s.reason] ?? s.reason}</span>
          <span aria-hidden="true">·</span>
          <span lang={langOf(s.title)}>{s.title}</span>
          {item.payload?.source && <span className="ml-auto">{item.payload.source}</span>}
        </div>
        {item.kind === "matching" ? (
          <Matching key={i} exercise={asExercise(item)} onDone={(ok) => answer(ok, "", ok)} />
        ) : (
          <Typed key={i} item={item} onDone={answer} />
        )}
      </div>
    </>
  );
}

function StepTrack({ steps, current }: { steps: PracticeStep[]; current: number }) {
  return (
    <ol aria-label="Skills in this session" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {steps.map((s, i) => (
        <li
          key={s.skill}
          lang={langOf(s.title)}
          aria-current={i === current ? "step" : undefined}
          className={
            i === current
              ? "font-medium text-stone-900 dark:text-stone-100"
              : i < current
                ? "text-stone-500 line-through decoration-stone-400 dark:text-stone-400 dark:decoration-stone-600"
                : "text-stone-500 dark:text-stone-400"
          }
        >
          {s.title}
        </li>
      ))}
    </ol>
  );
}

function asExercise(item: PracticeItem): Exercise {
  return {
    id: item.itemId,
    kind: "matching",
    grammarPointSlug: "",
    prompt: item.prompt,
    answer: item.answer,
    payload: item.payload,
  };
}

/** A typed answer: fill-in-the-blank, or English-to-Korean recall for a word. */
function Typed({
  item,
  onDone,
}: {
  item: PracticeItem;
  onDone: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  const recall = item.kind === "recall";
  const spoken = item.answer[0] ? spokenText(item.answer[0]) : "";
  return (
    <TypedAnswer
      label={
        recall ? "Type it in Korean" : item.payload?.speak ? "Listen and write" : "Fill in the blank"
      }
      prompt={item.prompt}
      // A word is answered as Learn accepts it, in any form its entry stands for.
      accepted={recall ? item.answer.flatMap(acceptedForms) : item.answer}
      extras={<PromptExtras payload={item.payload} chapterId={item.chapterId} />}
      placeholder={recall ? "한국어로" : "___"}
      promptClass="mt-2 text-2xl leading-snug"
      inputClass="text-xl"
      onDone={onDone}
      verdict={(outcome) => (
        <>
          {outcome === "right" ? (
            "Correct."
          ) : (
            <>
              {missLead(outcome)}
              <span lang="ko" className="text-stone-800 dark:text-stone-200">
                {item.answer.join(" / ")}
              </span>
            </>
          )}
          {spoken && (
            <span className="ml-2 inline-block align-middle">
              <SpeakButton text={spoken} />
            </span>
          )}
        </>
      )}
    />
  );
}

function Done({
  steps,
  cards,
  results,
  finish,
  error,
  onAgain,
}: {
  steps: PracticeStep[];
  cards: PracticeCard[];
  results: Mark[];
  finish: () => Promise<unknown>;
  error: unknown;
  onAgain: () => void;
}) {
  const qc = useQueryClient();
  // undefined while saving and re-reading; null if the new figures could not
  // be read, in which case the answers are still saved.
  const [after, setAfter] = useState<Map<string, SkillMastery> | null | undefined>(undefined);
  // Land on the next step, so leaving or going again is one keypress away.
  const landing = useStep<HTMLAnchorElement>({ top: true });

  useEffect(() => {
    let live = true;
    void (async () => {
      await finish();
      await refreshProgress(qc);
      try {
        const m = await api.skills();
        if (live) setAfter(new Map(m.skills.map((s) => [s.id, s.mastery])));
      } catch {
        if (live) setAfter(null);
      }
    })();
    return () => {
      live = false;
    };
  }, [finish, qc]);

  const right = results.filter(Boolean).length;
  return (
    <>
      <DocTitle page="Practice complete" />
      <p className="text-sm text-stone-500 dark:text-stone-400">Session complete</p>
      <h1 className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
        {right} / {cards.length}
        <span className="sr-only"> right</span>
      </h1>
      <SaveError error={error} className="mt-4" />

      <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
        What moved
      </h2>
      <p role="status" className="sr-only">
        {right} / {cards.length} right. {after === undefined ? "Updating your skills…" : after === null ? "" : "Skills updated."}
      </p>
      <ul className="mt-3 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
        {steps.map((s, step) => {
          const mine = cards.map((c, i) => ({ c, i })).filter(({ c }) => c.step === step);
          const ok = mine.filter(({ i }) => results[i]).length;
          const now = after?.get(s.skill);
          const before = s.mastery.status !== "untested";
          const delta = now ? Math.round((now.mastery - s.mastery.mastery) * 100) : 0;
          return (
            <li key={s.skill} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 py-3.5">
              <div className="min-w-0">
                <p className="text-xs text-stone-500 dark:text-stone-400">
                  {REASON_LABEL[s.reason] ?? s.reason}
                </p>
                <Link
                  to={`/skills?focus=${encodeURIComponent(s.skill)}`}
                  lang={langOf(s.title)}
                  className="font-medium hover:underline"
                >
                  {s.title}
                </Link>
              </div>
              <span className="ml-auto text-xs tabular-nums text-stone-500 dark:text-stone-400">
                {ok}/{mine.length} right
              </span>
              <span className="w-44 shrink-0 text-right text-sm tabular-nums">
                {now ? (
                  <>
                    {/* A skill with nothing behind it has no figure to start
                        from; the 50% it is held at is only an assumption. */}
                    <span className="text-stone-500 dark:text-stone-400">
                      {before ? pctText(s.mastery.mastery) : STATUS_LABEL.untested} →{" "}
                    </span>
                    <span className="font-medium">{pctText(now.mastery)}</span>
                    {before && delta !== 0 && (
                      <span
                        className={
                          delta > 0
                            ? "ml-2 text-green-700 dark:text-green-400"
                            : "ml-2 text-red-700 dark:text-red-400"
                        }
                      >
                        {delta > 0 ? "+" : "−"}
                        {Math.abs(delta)}
                      </span>
                    )}
                    <span className="ml-2 text-xs text-stone-500 dark:text-stone-400">
                      {STATUS_LABEL[now.status]}
                    </span>
                  </>
                ) : (
                  <span className="text-stone-500 dark:text-stone-400">
                    {after === undefined ? "…" : pctText(s.mastery.mastery)}
                  </span>
                )}
              </span>
            </li>
          );
        })}
      </ul>
      {after === null && error == null && (
        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
          Your answers are saved. The new figures will show on the Skills page.
        </p>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        <Link
          {...landing}
          onClick={(e) => isSecondClick(e) && e.preventDefault()}
          to="/skills"
          className={primaryButton}
        >
          See your skills
        </Link>
        <button type="button" onClick={onAgain} className={secondaryButton}>
          Another round
        </button>
      </div>
    </>
  );
}
