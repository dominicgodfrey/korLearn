import { useQueries } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { api, type Exercise, type GrammarPoint } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import {
  eyebrow,
  isChapterId,
  primaryButton,
  secondaryButton,
  textField,
} from "../components/Page";
import { PromptExtras } from "../components/PromptExtras";
import { hasHangul, isCorrect, shuffle, useSession, useStopwatch } from "../study";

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
        enabled: isChapterId(chapterId),
      },
      {
        queryKey: ["exercises", chapterId],
        queryFn: () => api.exercises(chapterId),
        enabled: isChapterId(chapterId),
      },
    ],
  });

  const steps = useMemo(
    () => (grammar.data && exercises.data ? plan(grammar.data, exercises.data) : []),
    [grammar.data, exercises.data],
  );

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={grammar.isPending || exercises.isPending}
      error={grammar.error ?? exercises.error}
      empty={
        grammar.data && exercises.data && steps.length === 0
          ? "This chapter has no grammar points or exercises yet."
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
        <Teach key={step.point.id} point={step.point} onNext={() => setIndex((i) => i + 1)} />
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
      <p className={eyebrow}>Pattern</p>
      <h2 lang={hasHangul(point.title) ? "ko" : undefined} className="mt-1 text-2xl font-semibold">
        {point.title}
      </h2>
      <p className="mt-3 leading-relaxed text-stone-700 dark:text-stone-300">
        {point.explanation}
      </p>

      <div className="mt-5 rounded-lg border border-stone-300 bg-white px-5 py-4 dark:border-stone-700 dark:bg-stone-900">
        <p className={eyebrow}>Example</p>
        <div className="mt-2 flex items-center gap-2">
          <p lang="ko" className="text-xl">
            {point.exampleKorean}
          </p>
          <SpeakButton text={point.exampleKorean} />
        </div>
        <p className="mt-1 text-stone-600 dark:text-stone-400">{point.exampleEnglish}</p>
      </div>

      <button type="button" autoFocus onClick={onNext} className={`${primaryButton} mt-5`}>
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
  const flash = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(flash.current), []);

  const complete = matched.size === pairs.length && pairs.length > 0;

  function choose(right: string) {
    if (!picked) return;
    const expected = pairs.find(([l]) => l === picked)?.[1];
    if (expected === right) {
      setMatched((m) => new Set(m).add(picked));
      setPicked(null);
      setWrong(null);
      return;
    }
    setMistakes((n) => n + 1);
    setWrong(right);
    window.clearTimeout(flash.current);
    flash.current = window.setTimeout(() => setWrong(null), 500);
    setPicked(null);
  }

  // Both columns share one look; only the language mark differs, so Korean
  // gets the Hangul font whichever side it is on.
  const item = (state: "matched" | "picked" | "wrong" | "idle") =>
    [
      "flex w-full items-baseline gap-2 rounded-md border px-3 py-2 text-left text-lg transition-colors",
      state === "matched"
        ? "border-green-600 bg-green-50 text-stone-600 dark:border-green-700 dark:bg-green-950 dark:text-stone-300"
        : state === "picked"
          ? "border-stone-700 bg-stone-100 dark:border-stone-300 dark:bg-stone-800"
          : state === "wrong"
            ? "border-red-500 bg-red-50 dark:bg-red-950"
            : "border-stone-300 hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500",
    ].join(" ");

  const tick = (
    <span aria-hidden="true" className="ml-auto text-sm text-green-700 dark:text-green-400">
      ✓
    </span>
  );

  return (
    <div>
      <p className={eyebrow}>Match</p>
      <h2 lang={hasHangul(exercise.prompt) ? "ko" : undefined} className="mt-1 text-lg font-medium">
        {exercise.prompt}
      </h2>
      <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
        Pick an item on the left, then its match on the right.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="space-y-2">
          {pairs.map(([left]) => {
            const done = matched.has(left);
            return (
              <button
                key={left}
                type="button"
                aria-pressed={picked === left}
                // aria-disabled, not disabled: a matched item keeps focus
                // instead of dropping it to the page.
                aria-disabled={done || undefined}
                onClick={() => {
                  if (!done) setPicked(left);
                }}
                className={item(done ? "matched" : picked === left ? "picked" : "idle")}
              >
                <span lang={hasHangul(left) ? "ko" : undefined}>{left}</span>
                {done && tick}
              </button>
            );
          })}
        </div>
        <div className="space-y-2">
          {rights.map((right) => {
            const done = pairs.some(([l, r]) => r === right && matched.has(l));
            return (
              <button
                key={right}
                type="button"
                aria-disabled={done || undefined}
                onClick={() => {
                  if (!done) choose(right);
                }}
                className={item(done ? "matched" : wrong === right ? "wrong" : "idle")}
              >
                <span lang={hasHangul(right) ? "ko" : undefined}>{right}</span>
                {done && tick}
              </button>
            );
          })}
        </div>
      </div>

      <div role="status" className="mt-5">
        {complete ? (
          <p className="text-sm text-stone-600 dark:text-stone-300">
            {mistakes === 0
              ? "All matched, no mistakes."
              : `All matched, after ${mistakes} wrong ${mistakes === 1 ? "pick" : "picks"}.`}
          </p>
        ) : (
          wrong !== null && (
            <p className="text-sm text-red-700 dark:text-red-400">Not a match. Try again.</p>
          )
        )}
      </div>

      {complete && (
        <button
          type="button"
          autoFocus
          onClick={() => onDone(mistakes === 0)}
          className={`${primaryButton} mt-3`}
        >
          Continue
        </button>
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
  const labelId = useId();
  const promptId = useId();

  useEffect(() => input.current?.focus(), []);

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
        setVerdict(isCorrect(value, exercise.answer));
      }}
    >
      <p id={labelId} className={eyebrow}>
        Fill in the blank
      </p>
      <p
        id={promptId}
        lang={hasHangul(exercise.prompt) ? "ko" : undefined}
        className="mt-2 text-2xl"
      >
        {exercise.prompt}
      </p>
      <PromptExtras payload={exercise.payload} chapterId={Number(useParams().id)} />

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
        className={`${textField} mt-4 text-xl`}
        placeholder="___"
      />

      <div role="status" className="mt-4">
        {verdict !== null && (
          <p className={verdict ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
            {verdict ? (
              "Correct."
            ) : (
              <>
                Not quite. The answer is{" "}
                <span lang="ko" className="text-stone-800 dark:text-stone-200">
                  {exercise.answer.join(" / ")}
                </span>
              </>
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
