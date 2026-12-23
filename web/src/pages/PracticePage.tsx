import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { acceptedForms } from "../answers";
import { api, isNotFound, type PracticeItem, type PracticeStep } from "../api";
import { Ask, type Given } from "../components/Ask";
import { Missed } from "../components/Missed";
import { ModuleHeader } from "../components/Module";
import { useSpeech } from "../speech";
import {
  Dock,
  ErrorBox,
  Loading,
  mainButton,
  Mixed,
  Page,
  PatternTitle,
  quietButton,
  SaveError,
  Sitting,
  Stage,
  StepButton,
} from "../components/Page";
import { canAsk } from "../components/PromptExtras";
import { TypedAnswer } from "../components/TypedAnswer";
import { isSecondClick, useStep } from "../step";
import {
  firstTries,
  practiceCards,
  practiceKey,
  restorePractice,
  turnAfter,
  turnKey,
  type Mark,
  type PracticeCard,
  type PracticePlace,
  type Turn,
} from "../place";
import { howItWent, whyThis } from "../practiceWords";
import { findRun, refreshProgress, useLine, useStopwatch, type Pickup } from "../study";
import { TaughtUpTo, useTaught } from "../taught";

/** Where leaving goes: a session is of no one lesson. */
const PROGRESS = "/progress";

/** A session to run: its steps, its questions, and the saved place it goes on from, if any. */
interface Plan {
  steps: PracticeStep[];
  turns: Turn<PracticeCard>[];
  saved: Pickup<PracticePlace>["saved"];
}

/** The session left part way, its items read again, or a new one. */
async function planSession(skill: string | undefined, audio: boolean): Promise<Plan> {
  const saved = await findRun<PracticePlace>({ mode: "skill_practice", skill });
  const kept = saved && restorePractice(saved.state, await liveItems(saved.state, audio));
  if (kept) {
    const { steps, turns, marks } = kept;
    return { steps, turns, saved: { sessionId: saved.sessionId, state: placeOf(steps, turns, marks) } };
  }
  const { steps } = await api.practice(skill, audio);
  return { steps, turns: practiceCards(steps).map((item) => ({ item, again: 0 })), saved: null };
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

const keyOf = ({ item, again }: Turn<PracticeCard>) => turnKey(practiceKey(item), again);

function placeOf(steps: PracticeStep[], turns: Turn<PracticeCard>[], marks: Mark[]): PracticePlace {
  return { steps: steps.map(({ items: _, ...step }) => step), items: turns.map(keyOf), marks };
}

/**
 * Targeted practice. Without ?skill= it drills the diagnosis: what Progress puts
 * first comes first, and a couple of the skills each root cause explains come
 * last, so the session ends on whether fixing the root helped. With ?skill= it
 * drills toward that skill, its shaky prerequisites first. What is missed comes
 * back at the end of the run.
 *
 * Items come from every lesson, so the session belongs to no chapter. One left
 * part way is picked up at its next question, each skill's on its own.
 */
export function PracticePage() {
  const [params] = useSearchParams();
  const skill = params.get("skill") ?? undefined;
  // Each round is its own plan: "Another round" asks for a fresh one rather
  // than replaying the snapshot just finished.
  // So does a link that leads to this same address.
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
      <Notice title="Skill not found">There&rsquo;s no skill at this address to practice.</Notice>
    );
  }
  if (started) {
    return (
      <TaughtUpTo>
        <Sitting>
          <Run
            key={planKey}
            steps={run.steps}
            turns={run.turns}
            saved={run.saved}
            skill={skill}
            onAgain={() => setAgain((n) => n + 1)}
          />
        </Sitting>
      </TaughtUpTo>
    );
  }
  if (plan.data && plan.data.steps.length > 0) {
    return (
      <Sitting>
        <Intro
          steps={plan.data.steps}
          focused={!!skill}
          onStart={() => setRun({ ...plan.data, key: planKey })}
        />
      </Sitting>
    );
  }
  if (plan.data) {
    return (
      <Notice title="Practice">
        {skill
          ? "There's nothing to practice for this one yet."
          : "Nothing needs extra practice right now. Work through a lesson's patterns, and what you keep missing will show up here."}
      </Notice>
    );
  }
  return (
    <Page title="Practice">
      {plan.error ? (
        <ErrorBox error={plan.error} title="Your practice session couldn't be planned" />
      ) : (
        <Loading what="your practice session" />
      )}
    </Page>
  );
}

/** Why there is no session to show, and where to go instead. */
function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Page title={title}>
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-3 max-w-[30rem]">{children}</p>
      <Link to={PROGRESS} className={`${mainButton} mt-8`}>
        See your progress
      </Link>
    </Page>
  );
}

/** What the session is about, why, and Start. */
function Intro({
  steps,
  focused,
  onStart,
}: {
  steps: PracticeStep[];
  focused: boolean;
  onStart: () => void;
}) {
  const total = practiceCards(steps).length;
  const about = focused ? steps[steps.length - 1]! : steps[0]!;
  const id = useId();
  return (
    <>
      <ModuleHeader title="Practice" to={PROGRESS} done={0} total={total} />
      <Stage>
        <div id={id}>
          <h2>
            <PatternTitle title={about.title} />
          </h2>
          <p className="mx-auto mt-5 max-w-[26rem] text-lg text-balance">
            <Mixed>{whyThis(steps, focused)}</Mixed>
          </p>
          <p className="mt-3 text-quiet">
            {total} {total === 1 ? "question" : "questions"}
          </p>
        </div>
      </Stage>
      <Dock>
        <StepButton top onStep={onStart} describedBy={id}>
          Start
        </StepButton>
      </Dock>
    </>
  );
}

function Run({
  steps,
  turns: planned,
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
    planned,
    { keyOf, extra: { steps: placeOf(steps, [], []).steps } },
  );
  const { items: turns, index: i, progress, error } = run;
  const clock = useStopwatch();
  const { words } = useTaught();

  const turn = turns[i];
  if (!turn) {
    return (
      <Done
        steps={steps}
        tries={firstTries(turns, run.marks)}
        finish={run.finish}
        error={error}
        onAgain={onAgain}
      />
    );
  }

  const { item } = turn.item;
  const answer = (given: Given) => {
    run.answer(
      { itemType: item.itemType, itemId: item.itemId, ...given, elapsedMs: clock.elapsed() },
      { again: turnAfter(turn, given.correct) },
    );
    clock.reset();
  };

  return (
    <>
      <ModuleHeader
        title="Practice"
        to={PROGRESS}
        {...progress}
        again={turn.again > 0}
        error={error}
        pickedUp={run.pickedUp}
      />
      {item.kind === "recall" ? (
        <TypedAnswer
          key={i}
          label="Type it in Korean"
          prompt={item.prompt}
          // A word is answered as Learn accepts it, in any form its entry stands for.
          accepted={[...item.answer.flatMap(acceptedForms), ...item.accept]}
          words={words}
          onDone={(correct, userAnswer, originalCorrect) =>
            answer({ stage: "typed", correct, originalCorrect, userAnswer })
          }
        />
      ) : (
        <Ask
          key={i}
          exercise={{ ...item, kind: item.kind }}
          chapterId={item.chapterId}
          onSkip={() => {
            // A sound that will not play: nothing was asked, so nothing is recorded.
            run.pass();
            clock.reset();
          }}
          onDone={answer}
        />
      )}
    </>
  );
}

function Done({
  steps,
  tries,
  finish,
  error,
  onAgain,
}: {
  steps: PracticeStep[];
  /** How each question went, less a sound that would not play. */
  tries: { item: PracticeCard; right: boolean }[];
  finish: () => Promise<unknown>;
  error: unknown;
  onAgain: () => void;
}) {
  const qc = useQueryClient();
  const [saved, setSaved] = useState(false);
  // Land on the next step, so leaving or going again is one keypress away.
  const landing = useStep<HTMLAnchorElement & HTMLButtonElement>({ top: true });

  useEffect(() => {
    let live = true;
    void finish().then(() => {
      if (live) setSaved(true);
      void refreshProgress(qc);
    });
    return () => {
      live = false;
    };
  }, [finish, qc]);

  const asked = tries.length;
  const missed = tries.filter((t) => !t.right);
  const right = asked - missed.length;
  const rows = steps
    .map((s, step) => {
      const own = tries.filter((t) => t.item.step === step);
      return { ...s, asked: own.length, right: own.filter((t) => t.right).length };
    })
    .filter((r) => r.asked > 0);
  const again = missed.length > 0;

  const leave = (look: string) => (
    <Link
      {...(again ? {} : landing)}
      onClick={(e) => isSecondClick(e) && e.preventDefault()}
      to={PROGRESS}
      className={look}
    >
      See your progress
    </Link>
  );
  const another = (look: string) => (
    <button
      type="button"
      {...(again ? landing : {})}
      onClick={(e) => !isSecondClick(e) && onAgain()}
      className={look}
    >
      Another round
    </button>
  );

  return (
    <>
      <ModuleHeader title="Practice complete" to={PROGRESS} done={asked} total={asked} />
      <Stage high>
        <h2 className="mt-[6dvh] text-3xl font-semibold tracking-tight">
          {asked === 0 ? "Finished" : `${right} of ${asked} right`}
        </h2>
        <p role="status" className="mt-3 max-w-[26rem] text-lg text-balance">
          {asked === 0 ? (
            "Nothing was answered, so there is no score for this run."
          ) : (
            <Mixed>{howItWent(rows)}</Mixed>
          )}
        </p>
        <ul className="mt-8 w-full border-t border-line text-left">
          {rows.map((r) => (
            <li
              key={r.skill}
              className="flex min-h-14 items-center justify-between gap-4 border-b border-line py-2"
            >
              <span className="min-w-0 text-lg">
                <Mixed>{r.title}</Mixed>
              </span>
              <span className="shrink-0 tabular-nums text-quiet">
                {r.right} of {r.asked} right
              </span>
            </li>
          ))}
        </ul>
        <Missed items={missed.map((t) => t.item.item)} />
        <p className="mt-3 text-sm text-quiet">
          {asked === 0 ? "" : !saved ? "Saving…" : error == null ? "Your answers are saved." : ""}
        </p>
        <SaveError error={error} className="mt-3" />
      </Stage>
      <Dock>
        {again ? another(mainButton) : leave(mainButton)}
        {again ? leave(quietButton) : another(quietButton)}
      </Dock>
    </>
  );
}
