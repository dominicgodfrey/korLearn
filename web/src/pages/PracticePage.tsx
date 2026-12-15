import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";

import { PromptExtras } from "../components/PromptExtras";

import { api, type Exercise, type PracticeItem, type PracticeStep, type SkillMastery } from "../api";
import { SpeakButton } from "../components/Module";
import { ErrorBox, Loading, Page } from "../components/Page";
import { REASON_LABEL, STATUS_COLOR, STATUS_LABEL, pctText, statusText } from "../skillUi";
import { isCorrect, useSession, useStopwatch } from "../study";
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
  const plan = useQuery({
    queryKey: ["practice", skill ?? ""],
    queryFn: () => api.practice(skill),
    // A plan is a snapshot of the diagnosis at the moment you start; it must
    // not re-plan under you as your answers change the estimates.
    staleTime: Infinity,
    gcTime: 0,
  });
  const [started, setStarted] = useState(false);

  return (
    <Page>
      {plan.isPending && <Loading what="your session" />}
      {plan.error && <ErrorBox error={plan.error} />}
      {plan.data &&
        (started ? (
          <Run key={skill ?? "auto"} steps={plan.data.steps} />
        ) : (
          <Intro steps={plan.data.steps} focused={!!skill} onStart={() => setStarted(true)} />
        ))}
    </Page>
  );
}

function Intro({ steps, focused, onStart }: { steps: PracticeStep[]; focused: boolean; onStart: () => void }) {
  const total = steps.reduce((n, s) => n + s.items.length, 0);
  const target = steps[steps.length - 1];
  if (steps.length === 0) {
    return (
      <>
        <h1 className="text-2xl font-semibold tracking-tight">Practice</h1>
        <p className="mt-3 text-sm text-stone-500">
          {focused
            ? "There is nothing to drill for this skill yet."
            : "Nothing is flagged, so there is nothing targeted to practise yet. Work through a lesson's grammar module, and weak spots will show up here."}
        </p>
        <Link to="/skills" className="mt-6 inline-block text-sm font-medium hover:underline">
          ← Skills
        </Link>
      </>
    );
  }
  return (
    <>
      <p className="text-sm text-stone-500">{focused ? "Focused practice" : "Your weak spots"}</p>
      <h1 className="font-korean mt-1 text-2xl font-semibold tracking-tight">
        {focused ? target!.title : "Fix the roots first"}
      </h1>
      <p className="mt-2 text-sm text-stone-600 dark:text-stone-300">
        {total} items, in this order. Foundations come first, because a miss there makes every
        later step look worse than it is.
      </p>

      <ol className="mt-6 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
        {steps.map((s, i) => (
          <li key={s.skill} className="flex items-center gap-4 px-5 py-3.5">
            <span className="w-5 text-xs tabular-nums text-stone-400">{i + 1}</span>
            <div className="min-w-0">
              <p className="text-xs text-stone-500">{REASON_LABEL[s.reason] ?? s.reason}</p>
              <p className="font-korean truncate font-medium">{s.title}</p>
            </div>
            <span className="ml-auto flex shrink-0 items-center gap-2 text-sm text-stone-500">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: STATUS_COLOR[s.mastery.status] }} />
              {statusText(s.mastery)}
            </span>
            <span className="w-14 shrink-0 text-right text-xs tabular-nums text-stone-400">
              {s.items.length} item{s.items.length === 1 ? "" : "s"}
            </span>
          </li>
        ))}
      </ol>

      <button
        onClick={onStart}
        className="mt-6 rounded-md bg-stone-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900 dark:hover:bg-white"
      >
        Start
      </button>
    </>
  );
}

interface Card {
  step: number;
  item: PracticeItem;
}

function Run({ steps }: { steps: PracticeStep[] }) {
  const cards = useMemo<Card[]>(
    () => steps.flatMap((s, step) => s.items.map((item) => ({ step, item }))),
    [steps],
  );
  const [i, setI] = useState(0);
  const [results, setResults] = useState<boolean[]>([]);
  const { record, finish, error } = useSession(null, "skill_practice");
  const clock = useStopwatch();

  if (i >= cards.length) {
    return <Done steps={steps} cards={cards} results={results} finish={finish} error={error} />;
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
      <div className="flex items-center gap-3 text-sm">
        <Link to="/skills" className="text-stone-500 hover:underline">
          ← Skills
        </Link>
        <span className="ml-auto tabular-nums text-stone-500">
          {i + 1} / {cards.length}
        </span>
      </div>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-stone-200 dark:bg-stone-800">
        <div
          className="h-full rounded-full bg-stone-800 transition-[width] duration-300 dark:bg-stone-200"
          style={{ width: `${(i / cards.length) * 100}%` }}
        />
      </div>
      <StepTrack steps={steps} current={step} />

      <div
        className="mt-6 rounded-xl border border-stone-200 bg-white p-6 dark:border-stone-800 dark:bg-stone-900"
      >
        <div className="mb-5 flex items-center gap-2 text-xs text-stone-500">
          <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ background: STATUS_COLOR[s.mastery.status] }} />
          <span>{REASON_LABEL[s.reason] ?? s.reason}</span>
          <span>·</span>
          <span className="font-korean">{s.title}</span>
          {item.payload?.source && <span className="ml-auto text-stone-400">{item.payload.source}</span>}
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
    <ol className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
      {steps.map((s, i) => (
        <li
          key={s.skill}
          className={`font-korean ${
            i === current ? "text-stone-900 dark:text-stone-100" : i < current ? "text-stone-400 line-through decoration-stone-300" : "text-stone-400"
          }`}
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
  useEffect(() => input.current?.focus(), []);
  const recall = item.kind === "recall";

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict !== null) onDone(verdict, typed, verdict);
        else setVerdict(isCorrect(typed, item.answer));
      }}
    >
      <p className="text-xs uppercase tracking-wide text-stone-400">{recall ? "In Korean" : "Fill in the blank"}</p>
      <p className={`mt-2 text-2xl leading-snug ${recall ? "" : "font-korean"}`}>{item.prompt}</p>
      <PromptExtras payload={item.payload} chapterId={item.chapterId} />

      <input
        ref={input}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        readOnly={verdict !== null}
        lang="ko"
        autoComplete="off"
        spellCheck={false}
        className={[
          "font-korean mt-5 w-full rounded-lg border bg-white px-4 py-3 text-xl outline-none dark:bg-stone-950",
          verdict === null
            ? "border-stone-300 focus:border-stone-600 dark:border-stone-700"
            : verdict
              ? "border-green-600"
              : "border-red-500",
        ].join(" ")}
        placeholder="한국어로"
      />

      {verdict === null ? (
        <div className="mt-4 flex items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
          >
            Check
          </button>
          <span className="text-xs text-stone-400">Enter</span>
        </div>
      ) : (
        <div className="mt-4">
          <p className={verdict ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
            {verdict ? "Correct." : "Not quite. "}
            {!verdict && <span className="font-korean text-stone-800 dark:text-stone-100">{item.answer.join(" / ")}</span>}
            <span className="ml-2 inline-block align-middle">
              <SpeakButton text={item.answer[0]!} />
            </span>
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="submit"
              autoFocus
              className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
            >
              Continue
            </button>
            {!verdict && (
              <button
                type="button"
                onClick={() => onDone(true, typed, false)}
                className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700"
              >
                I was right
              </button>
            )}
          </div>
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
}: {
  steps: PracticeStep[];
  cards: Card[];
  results: boolean[];
  finish: () => Promise<unknown>;
  error: unknown;
}) {
  const qc = useQueryClient();
  const [after, setAfter] = useState<Map<string, SkillMastery> | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      await finish();
      // Everything but the plan itself, which must stay the one you just ran.
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "practice" });
      const m = await api.skills();
      if (live) setAfter(new Map(m.skills.map((s) => [s.id, s.mastery])));
    })();
    return () => {
      live = false;
    };
  }, [finish, qc]);

  const right = results.filter(Boolean).length;
  return (
    <>
      <p className="text-sm text-stone-500">Session complete</p>
      <h1 className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
        {right} / {cards.length}
      </h1>
      {error != null && <div className="mt-4"><ErrorBox error={error} /></div>}

      <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-stone-500">What moved</h2>
      <ul className="mt-3 divide-y divide-stone-200 rounded-xl border border-stone-200 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900">
        {steps.map((s, step) => {
          const mine = cards.map((c, i) => ({ c, i })).filter(({ c }) => c.step === step);
          const ok = mine.filter(({ i }) => results[i]).length;
          const now = after?.get(s.skill);
          const delta = now ? now.mastery - s.mastery.mastery : 0;
          return (
            <li key={s.skill} className="flex items-center gap-4 px-5 py-3.5">
              <div className="min-w-0">
                <p className="text-xs text-stone-500">{REASON_LABEL[s.reason] ?? s.reason}</p>
                <Link to={`/skills?focus=${encodeURIComponent(s.skill)}`} className="font-korean font-medium hover:underline">
                  {s.title}
                </Link>
              </div>
              <span className="ml-auto text-xs tabular-nums text-stone-400">
                {ok}/{mine.length} right
              </span>
              <span className="w-44 shrink-0 text-right text-sm tabular-nums">
                {now ? (
                  <>
                    <span className="text-stone-400">{pctText(s.mastery.mastery)} → </span>
                    <span className="font-medium">{pctText(now.mastery)}</span>
                    <span className={delta >= 0 ? "ml-2 text-green-700 dark:text-green-400" : "ml-2 text-red-600 dark:text-red-400"}>
                      {delta >= 0 ? "+" : "−"}
                      {Math.abs(Math.round(delta * 100))}
                    </span>
                    <span className="ml-2 text-xs text-stone-500">{STATUS_LABEL[now.status]}</span>
                  </>
                ) : (
                  <span className="text-stone-400">…</span>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      <div className="mt-6 flex gap-3">
        <Link
          to="/skills"
          className="rounded-md bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-100 dark:text-stone-900"
        >
          See your skills
        </Link>
        <button
          onClick={() => window.location.reload()}
          className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700"
        >
          Another round
        </button>
      </div>
    </>
  );
}
