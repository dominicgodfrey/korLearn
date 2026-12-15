import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";

import {
  api,
  isNotFound,
  type Exercise,
  type PracticeItem,
  type PracticeStep,
  type SkillMastery,
} from "../api";
import { SpeakButton } from "../components/Module";
import {
  BackLink,
  DocTitle,
  ErrorBox,
  eyebrow,
  Loading,
  Page,
  primaryButton,
  secondaryButton,
  textField,
} from "../components/Page";
import { PromptExtras } from "../components/PromptExtras";
import { REASON_LABEL, STATUS_COLOR, STATUS_LABEL, pctText, statusText } from "../skillUi";
import { isCorrect, langOf, useSession, useStopwatch } from "../study";
import { Matching } from "./GrammarPage";

/**
 * Targeted practice. Without ?skill= it drills the diagnosis: root causes
 * first, then a couple of the skills each one explains, so the session ends
 * on whether fixing the root helped. With ?skill= it drills toward that skill,
 * its shaky prerequisites first.
 *
 * Items come from every lesson, so the session belongs to no chapter.
 */
export function PracticePage() {
  const [params] = useSearchParams();
  const skill = params.get("skill") ?? undefined;
  // Each round is its own plan: "Another round" asks for a fresh one rather
  // than replaying the snapshot just finished.
  const [round, setRound] = useState(0);
  const plan = useQuery({
    queryKey: ["practice", skill ?? "", round],
    queryFn: () => api.practice(skill),
    // A plan is a snapshot of the diagnosis at the moment you start; it must
    // not re-plan under you as your answers change the estimates.
    staleTime: Infinity,
    gcTime: 0,
  });
  // Which plan was started, so a new ?skill= or a new round shows its intro
  // instead of carrying "started" over and dropping into a session unseen.
  const planKey = `${skill ?? ""}:${round}`;
  const [startedFor, setStartedFor] = useState<string | null>(null);
  const started = startedFor === planKey;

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
      {plan.isPending && (
        <>
          <DocTitle page="Practice" />
          <Loading what="your practice session" />
        </>
      )}
      {plan.error && (
        <>
          <DocTitle page="Practice" />
          <ErrorBox error={plan.error} title="Your practice session couldn't be planned" />
        </>
      )}
      {plan.data &&
        (started ? (
          <Run
            key={planKey}
            steps={plan.data.steps}
            onAgain={() => setRound((r) => r + 1)}
          />
        ) : (
          <Intro steps={plan.data.steps} focused={!!skill} onStart={() => setStartedFor(planKey)} />
        ))}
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
          <li key={s.skill} className="flex items-center gap-4 px-5 py-3.5">
            <span className="w-5 text-xs tabular-nums text-stone-500 dark:text-stone-400">
              {i + 1}
            </span>
            <div className="min-w-0">
              <p className="text-xs text-stone-500 dark:text-stone-400">
                {REASON_LABEL[s.reason] ?? s.reason}
              </p>
              <p lang={langOf(s.title)} className="truncate font-medium">
                {s.title}
              </p>
            </div>
            <span className="ml-auto flex shrink-0 items-center gap-2 text-sm text-stone-500 dark:text-stone-400">
              <StatusDot status={s.mastery.status} />
              {statusText(s.mastery)}
            </span>
            <span className="w-14 shrink-0 text-right text-xs tabular-nums text-stone-500 dark:text-stone-400">
              {s.items.length} {s.items.length === 1 ? "item" : "items"}
            </span>
          </li>
        ))}
      </ol>

      <button type="button" autoFocus onClick={onStart} className={`${primaryButton} mt-6`}>
        Start
      </button>
    </>
  );
}

interface Card {
  step: number;
  item: PracticeItem;
}

function Run({ steps, onAgain }: { steps: PracticeStep[]; onAgain: () => void }) {
  const cards = useMemo<Card[]>(
    () => steps.flatMap((s, step) => s.items.map((item) => ({ step, item }))),
    [steps],
  );
  const [i, setI] = useState(0);
  const [results, setResults] = useState<boolean[]>([]);
  const { record, finish, error } = useSession(null, "skill_practice");
  const clock = useStopwatch();

  if (i >= cards.length) {
    return (
      <Done
        steps={steps}
        cards={cards}
        results={results}
        finish={finish}
        error={error}
        onAgain={onAgain}
      />
    );
  }

  const { step, item } = cards[i]!;
  const s = steps[step]!;

  const answer = (correct: boolean, typed: string, graderSaid: boolean) => {
    void record({
      itemType: item.itemType,
      itemId: item.itemId,
      stage: item.kind === "matching" ? "mc" : "typed",
      correct,
      originalCorrect: graderSaid,
      userAnswer: typed,
      elapsedMs: clock.elapsed(),
    });
    setResults((r) => [...r, correct]);
    clock.reset();
    setI((n) => n + 1);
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
      </p>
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
  const [typed, setTyped] = useState("");
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const promptId = useId();
  useEffect(() => input.current?.focus(), []);
  const recall = item.kind === "recall";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict !== null) {
          onDone(verdict, typed, verdict);
          return;
        }
        // Read the field itself: with a Korean IME the last syllable may still
        // be composing when Enter lands, and state can be one keystroke behind.
        const value = input.current?.value ?? typed;
        setTyped(value);
        setVerdict(isCorrect(value, item.answer));
      }}
    >
      <p id={labelId} className={eyebrow}>
        {recall ? "Say it in Korean" : "Fill in the blank"}
      </p>
      <p id={promptId} lang={langOf(item.prompt)} className="mt-2 text-2xl leading-snug">
        {item.prompt}
      </p>
      <PromptExtras payload={item.payload} chapterId={item.chapterId} />

      <input
        ref={input}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        readOnly={verdict !== null}
        aria-labelledby={`${labelId} ${promptId}`}
        lang="ko"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className={`${textField} mt-5 text-xl`}
        placeholder={recall ? "한국어로" : "___"}
      />

      <div role="status" className="mt-4">
        {verdict !== null && (
          <p
            className={
              verdict ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"
            }
          >
            {verdict ? (
              "Correct."
            ) : (
              <>
                Not quite. The answer is{" "}
                <span lang="ko" className="text-stone-800 dark:text-stone-200">
                  {item.answer.join(" / ")}
                </span>
              </>
            )}
            {item.answer[0] && (
              <span className="ml-2 inline-block align-middle">
                <SpeakButton text={item.answer[0]} />
              </span>
            )}
          </p>
        )}
      </div>

      {verdict === null ? (
        <button type="submit" className={`${primaryButton} mt-4`}>
          Check
        </button>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="submit" autoFocus className={primaryButton}>
            Continue
          </button>
          {!verdict && (
            <button
              type="button"
              onClick={() => onDone(true, typed, false)}
              className={secondaryButton}
            >
              I was right
            </button>
          )}
        </div>
      )}
    </form>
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
  cards: Card[];
  results: boolean[];
  finish: () => Promise<unknown>;
  error: unknown;
  onAgain: () => void;
}) {
  const qc = useQueryClient();
  // undefined while saving and re-reading; null if the new figures could not
  // be read, in which case the answers are still saved.
  const [after, setAfter] = useState<Map<string, SkillMastery> | null | undefined>(undefined);
  const primary = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      await finish();
      // Everything but the plan itself, which must stay the one you just ran.
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "practice" });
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

  // Land on the next step, so leaving or going again is one keypress away.
  useEffect(() => primary.current?.focus(), []);

  const right = results.filter(Boolean).length;
  return (
    <>
      <DocTitle page="Practice complete" />
      <p className="text-sm text-stone-500 dark:text-stone-400">Session complete</p>
      <h1 className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
        {right} / {cards.length}
        <span className="sr-only"> right</span>
      </h1>
      {error != null && (
        <div className="mt-4">
          <ErrorBox error={error} title="Some answers may not have been saved" />
        </div>
      )}

      <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
        What moved
      </h2>
      <p role="status" className="sr-only">
        {after === undefined ? "Updating your skills…" : after === null ? "" : "Skills updated."}
      </p>
      <ul className="mt-3 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
        {steps.map((s, step) => {
          const mine = cards.map((c, i) => ({ c, i })).filter(({ c }) => c.step === step);
          const ok = mine.filter(({ i }) => results[i]).length;
          const now = after?.get(s.skill);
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
                    <span className="text-stone-500 dark:text-stone-400">
                      {pctText(s.mastery.mastery)} →{" "}
                    </span>
                    <span className="font-medium">{pctText(now.mastery)}</span>
                    <span
                      className={
                        delta >= 0
                          ? "ml-2 text-green-700 dark:text-green-400"
                          : "ml-2 text-red-700 dark:text-red-400"
                      }
                    >
                      {delta >= 0 ? "+" : "−"}
                      {Math.abs(delta)}
                    </span>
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
      {after === null && (
        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
          Your answers are saved. The new figures will show on the Skills page.
        </p>
      )}

      <div className="mt-6 flex flex-wrap gap-2">
        <Link ref={primary} to="/skills" className={primaryButton}>
          See your skills
        </Link>
        <button type="button" onClick={onAgain} className={secondaryButton}>
          Another round
        </button>
      </div>
    </>
  );
}
