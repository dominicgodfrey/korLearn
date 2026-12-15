import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { api, type Exercise, type GrammarPoint } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { PromptExtras } from "../components/PromptExtras";
import { isCorrect, shuffle, useSession, useStopwatch } from "../study";

/**
 * One step of the module: either a point's explanation and worked example, or
 * one exercise. Flattened up front so progress is a position in a list rather
 * than three nested indices.
 */
type Step =
  | { kind: "teach"; point: GrammarPoint }
  | { kind: "exercise"; exercise: Exercise };

/**
 * Order within a point: the example first, then matching, then fill-in-blank.
 * Recognition before production — clicking a pair is a cheaper way to find out
 * you have not understood the pattern than typing a wrong ending.
 */
function plan(points: GrammarPoint[], exercises: Exercise[]): Step[] {
  const steps: Step[] = [];
  const used = new Set<number>();

  for (const point of points) {
    steps.push({ kind: "teach", point });
    for (const kind of ["matching", "fill_blank"] as const) {
      for (const e of exercises) {
        if (e.grammarPointSlug === point.slug && e.kind === kind) {
          steps.push({ kind: "exercise", exercise: e });
          used.add(e.id);
        }
      }
    }
  }
  // Exercises attributed to no point come last, as mixed review.
  for (const e of exercises) {
    if (!used.has(e.id)) steps.push({ kind: "exercise", exercise: e });
  }
  return steps;
}

export function GrammarPage() {
  const chapterId = Number(useParams().id);
  const [grammar, exercises] = useQueries({
    queries: [
      {
        queryKey: ["grammar", chapterId],
        queryFn: () => api.grammar(chapterId),
        enabled: Number.isFinite(chapterId),
      },
      {
        queryKey: ["exercises", chapterId],
        queryFn: () => api.exercises(chapterId),
        enabled: Number.isFinite(chapterId),
      },
    ],
  });

  const steps = useMemo(
    () => (grammar.data && exercises.data ? plan(grammar.data, exercises.data) : []),
    [grammar.data, exercises.data],
  );

  return (
    <ModuleFrame
      loading={grammar.isPending || exercises.isPending}
      error={grammar.error ?? exercises.error}
      empty={
        grammar.data && exercises.data && steps.length === 0
          ? "This chapter has no grammar points or exercises."
          : undefined
      }
    >
      {steps.length > 0 && <Run chapterId={chapterId} steps={steps} />}
    </ModuleFrame>
  );
}

function Run({ chapterId, steps }: { chapterId: number; steps: Step[] }) {
  const [index, setIndex] = useState(0);
  const [right, setRight] = useState(0);
  const [asked, setAsked] = useState(0);

  const { record, finish, error } = useSession(chapterId, "grammar");
  const watch = useStopwatch();

  const step = steps[index];

  function answered(exercise: Exercise, correct: boolean, typed: string, graderSaid: boolean) {
    void record({
      itemType: "exercise",
      itemId: exercise.id,
      // Matching is recognition, typing an ending is production. Recording
      // which rung it was keeps first-try accuracy comparable per stage.
      stage: exercise.kind === "matching" ? "mc" : "typed",
      correct,
      originalCorrect: graderSaid,
      userAnswer: typed,
      elapsedMs: watch.elapsed(),
    });
    watch.reset();
    setAsked((n) => n + 1);
    if (correct) setRight((n) => n + 1);
    setIndex((i) => i + 1);
  }

  if (!step) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Grammar" done={steps.length} total={steps.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="grammar"
          finish={finish}
          error={error}
          summary={`${right} of ${asked} exercises right on the first try.`}
        />
      </>
    );
  }

  return (
    <>
      <ModuleHeader chapterId={chapterId} title="Grammar" done={index} total={steps.length} />
      {step.kind === "teach" ? (
        <Teach point={step.point} onNext={() => setIndex((i) => i + 1)} />
      ) : step.exercise.kind === "matching" ? (
        <Matching
          key={step.exercise.id}
          exercise={step.exercise}
          onDone={(correct) => answered(step.exercise, correct, "", correct)}
        />
      ) : (
        <FillBlank
          key={step.exercise.id}
          exercise={step.exercise}
          onDone={(correct, typed, graderSaid) =>
            answered(step.exercise, correct, typed, graderSaid)
          }
        />
      )}
    </>
  );
}

function Teach({ point, onNext }: { point: GrammarPoint; onNext: () => void }) {
  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-stone-500">Pattern</p>
      <h2 className="font-korean mt-1 text-2xl font-semibold">{point.title}</h2>
      <p className="mt-3 leading-relaxed text-stone-700 dark:text-stone-300">
        {point.explanation}
      </p>

      <div className="mt-5 rounded-lg border border-stone-300 bg-white px-5 py-4 dark:border-stone-700 dark:bg-stone-900">
        <p className="text-xs uppercase tracking-wide text-stone-500">Example</p>
        <p className="font-korean mt-2 text-xl">
          {point.exampleKorean} <SpeakButton text={point.exampleKorean} />
        </p>
        <p className="mt-1 text-stone-600 dark:text-stone-400">{point.exampleEnglish}</p>
      </div>

      <button
        type="button"
        onClick={onNext}
        className="mt-5 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
      >
        Practice this
      </button>
    </div>
  );
}

/**
 * Click a Korean item, then its meaning. A pair that is wrong flashes and
 * releases rather than sticking, and the exercise is scored correct only if it
 * was completed without a single wrong pair — otherwise "matching" would score
 * 100% for anyone willing to click every combination.
 */
export function Matching({
  exercise,
  onDone,
}: {
  exercise: Exercise;
  onDone: (correct: boolean) => void;
}) {
  const pairs = exercise.payload?.pairs ?? [];
  const rights = useMemo(() => shuffle(pairs.map(([, r]) => r)), [pairs]);

  const [picked, setPicked] = useState<string | null>(null);
  const [matched, setMatched] = useState<Set<string>>(new Set());
  const [wrong, setWrong] = useState<string | null>(null);
  const [mistakes, setMistakes] = useState(0);

  const complete = matched.size === pairs.length && pairs.length > 0;

  function choose(right: string) {
    if (!picked) return;
    const expected = pairs.find(([l]) => l === picked)?.[1];
    if (expected === right) {
      setMatched((m) => new Set(m).add(picked));
      setPicked(null);
      return;
    }
    setMistakes((n) => n + 1);
    setWrong(right);
    setTimeout(() => setWrong(null), 500);
    setPicked(null);
  }

  return (
    <div>
      <p className="text-xs uppercase tracking-wide text-stone-500">Match</p>
      <h2 className="mt-1 text-lg font-medium">{exercise.prompt}</h2>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="space-y-2">
          {pairs.map(([left]) => (
            <button
              key={left}
              type="button"
              disabled={matched.has(left)}
              onClick={() => setPicked(left)}
              className={[
                "font-korean block w-full rounded-md border px-3 py-2 text-left text-lg",
                matched.has(left)
                  ? "border-green-600 bg-green-50 opacity-60 dark:bg-green-950"
                  : picked === left
                    ? "border-stone-600 bg-stone-100 dark:border-stone-400 dark:bg-stone-800"
                    : "border-stone-300 hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500",
              ].join(" ")}
            >
              {left}
            </button>
          ))}
        </div>
        <div className="space-y-2">
          {rights.map((right) => {
            const done = pairs.some(([l, r]) => r === right && matched.has(l));
            return (
              <button
                key={right}
                type="button"
                disabled={done}
                onClick={() => choose(right)}
                className={[
                  "block w-full rounded-md border px-3 py-2 text-left",
                  done
                    ? "border-green-600 bg-green-50 opacity-60 dark:bg-green-950"
                    : wrong === right
                      ? "border-red-500 bg-red-50 dark:bg-red-950"
                      : "border-stone-300 hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500",
                ].join(" ")}
              >
                {right}
              </button>
            );
          })}
        </div>
      </div>

      {complete && (
        <div className="mt-5">
          <p className="text-sm text-stone-600 dark:text-stone-300">
            {mistakes === 0 ? "All matched, no mistakes." : `All matched, after ${mistakes} wrong pick${mistakes === 1 ? "" : "s"}.`}
          </p>
          <button
            type="button"
            onClick={() => onDone(mistakes === 0)}
            className="mt-3 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
          >
            Continue
          </button>
        </div>
      )}
    </div>
  );
}

function FillBlank({
  exercise,
  onDone,
}: {
  exercise: Exercise;
  onDone: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict !== null) {
          onDone(verdict, typed, verdict);
          return;
        }
        setVerdict(isCorrect(typed, exercise.answer));
      }}
    >
      <p className="text-xs uppercase tracking-wide text-stone-500">Fill in the blank</p>
      <p className="font-korean mt-2 text-2xl">{exercise.prompt}</p>
      <PromptExtras payload={exercise.payload} chapterId={Number(useParams().id)} />

      <input
        ref={input}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        disabled={verdict !== null}
        lang="ko"
        autoComplete="off"
        className="font-korean mt-4 w-full rounded-md border border-stone-300 bg-white px-4 py-3 text-xl outline-none focus:border-stone-500 disabled:opacity-70 dark:border-stone-700 dark:bg-stone-900"
        placeholder="___"
      />

      {verdict === null ? (
        <button
          type="submit"
          className="mt-4 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
        >
          Check
        </button>
      ) : (
        <div className="mt-4">
          <p className={verdict ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
            {verdict ? "Correct." : "Not quite — "}
            {!verdict && (
              <span className="font-korean text-stone-700 dark:text-stone-200">
                {exercise.answer.join(" / ")}
              </span>
            )}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="submit"
              className="rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
            >
              Continue
            </button>
            {!verdict && (
              <button
                type="button"
                onClick={() => onDone(true, typed, false)}
                className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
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
