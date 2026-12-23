import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState, type ReactNode } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { acceptedForms } from "../answers";
import {
  api,
  isNotFound,
  type Exercise,
  type PracticeItem,
  type PracticeStep,
} from "../api";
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
import { Pick } from "../components/Pick";
import { canAsk, PromptExtras } from "../components/PromptExtras";
import { TypedAnswer } from "../components/TypedAnswer";
import { isSecondClick, useStep } from "../step";
import {
  practiceCards,
  practiceKey,
  restorePractice,
  type Mark,
  type PracticeCard,
  type PracticePlace,
} from "../place";
import { whyThis } from "../practiceWords";
import { findRun, refreshProgress, useLine, useStopwatch, type Pickup } from "../study";
import { TaughtUpTo, useTaught } from "../taught";
import { Matching } from "./GrammarPage";

/** Where leaving goes: a session is of no one lesson. */
const PROGRESS = "/progress";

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
        asked={run.asked}
        finish={run.finish}
        error={error}
        onAgain={onAgain}
      />
    );
  }

  const { item } = cards[i]!;

  const answer = (correct: boolean, typed: string, graderSaid: boolean) => {
    run.answer({
      itemType: item.itemType,
      itemId: item.itemId,
      stage: item.kind === "matching" || item.kind === "pick" ? "mc" : "typed",
      correct,
      originalCorrect: graderSaid,
      userAnswer: typed,
      elapsedMs: clock.elapsed(),
    });
    clock.reset();
  };

  return (
    <>
      <ModuleHeader
        title="Practice"
        to={PROGRESS}
        done={i}
        total={cards.length}
        error={error}
        pickedUp={run.pickedUp}
      />
      {item.kind === "matching" ? (
        <Matching key={i} exercise={asExercise(item)} onDone={(ok) => answer(ok, "", ok)} />
      ) : item.kind === "pick" ? (
        <Pick
          key={i}
          question={item}
          onSkip={() => {
            run.pass();
            clock.reset();
          }}
          onDone={(ok, picked) => answer(ok, picked, ok)}
        />
      ) : (
        <Typed key={i} item={item} onDone={answer} />
      )}
    </>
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
  const taught = useTaught();
  return (
    <TypedAnswer
      label={
        recall ? "Type it in Korean" : item.payload?.speak ? "Listen and write" : "Fill in the blank"
      }
      prompt={item.prompt}
      // A word is answered as Learn accepts it, in any form its entry stands for.
      accepted={recall ? [...item.answer.flatMap(acceptedForms), ...item.accept] : item.answer}
      extras={<PromptExtras payload={item.payload} chapterId={item.chapterId} />}
      words={recall ? taught.words : undefined}
      onDone={onDone}
    />
  );
}

function Done({
  steps,
  cards,
  results,
  asked,
  finish,
  error,
  onAgain,
}: {
  steps: PracticeStep[];
  cards: PracticeCard[];
  results: Mark[];
  /** How many were answered: a sound that would not play can be skipped. */
  asked: number;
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

  const right = results.filter(Boolean).length;
  const rows = steps
    .map((s, step) => {
      const marks = results.filter((m, i) => m !== null && cards[i]!.step === step);
      return { ...s, asked: marks.length, right: marks.filter(Boolean).length };
    })
    .filter((r) => r.asked > 0);
  // Missed most first: that is the one another round is for.
  const missed = rows
    .filter((r) => r.right < r.asked)
    .sort((a, b) => a.right / a.asked - b.right / b.asked);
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
      <ModuleHeader title="Practice complete" to={PROGRESS} done={cards.length} total={cards.length} />
      <Stage high>
        <h2 className="mt-[6dvh] text-3xl font-semibold tracking-tight">
          {asked === 0 ? "Finished" : `${right} of ${asked} right`}
        </h2>
        <p role="status" className="mt-3 max-w-[26rem] text-lg text-balance">
          {asked === 0 ? (
            "Nothing was answered, so there is no score for this run."
          ) : again ? (
            <>
              <Mixed>{missed[0]!.title}</Mixed> gave you the most trouble. Go again while it is
              fresh.
            </>
          ) : (
            "Nothing missed. You can move on."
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
