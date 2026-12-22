import { useQueries } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { spokenText } from "../answers";
import { api, type Exercise, type GrammarPoint } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton, useSpeech } from "../components/Module";
import { eyebrow, isChapterId, Mixed, StepButton } from "../components/Page";
import { canAsk, PromptExtras } from "../components/PromptExtras";
import { missLead, TypedAnswer } from "../components/TypedAnswer";
import type { Key, Line } from "../place";
import { hasHangul, shuffle, useLine, usePickup, useStopwatch, type Pickup } from "../study";

/**
 * One step of the module: either a point's explanation and worked example, or
 * one exercise. Flattened up front so progress is a position in a list rather
 * than three nested indices.
 */
type Step =
  | { kind: "teach"; point: GrammarPoint }
  | { kind: "exercise"; exercise: Exercise };

const stepKey = (step: Step): Key =>
  step.kind === "teach" ? `teach:${step.point.id}` : `exercise:${step.exercise.id}`;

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

  const speech = useSpeech();
  const steps = useMemo(
    () =>
      grammar.data && exercises.data
        ? plan(grammar.data, exercises.data.filter((e) => canAsk(e.payload, speech.available)))
        : [],
    [grammar.data, exercises.data, speech.available],
  );
  const pickup = usePickup<Line>({ mode: "grammar", chapterId }, isChapterId(chapterId));

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={grammar.isPending || exercises.isPending || !speech.known || pickup.isPending}
      error={
        (!grammar.data && grammar.error) ||
        (!exercises.data && exercises.error) ||
        pickup.error ||
        null
      }
      empty={
        grammar.data && exercises.data && steps.length === 0
          ? "This lesson has no grammar points or exercises yet."
          : undefined
      }
    >
      {steps.length > 0 && (
        <Run key={pickup.round} chapterId={chapterId} steps={steps} pickup={pickup} />
      )}
    </ModuleFrame>
  );
}

function Run({
  chapterId,
  steps: planned,
  pickup,
}: {
  chapterId: number;
  steps: Step[];
  pickup: Pickup<Line>;
}) {
  const run = useLine({ mode: "grammar", chapterId }, pickup, planned, {
    keyOf: stepKey,
    extra: {},
  });
  const { items: steps, index, error } = run;
  const watch = useStopwatch();

  const step = steps[index];

  function answered(exercise: Exercise, correct: boolean, typed: string, graderSaid: boolean) {
    run.answer({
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
  }

  if (!step) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Grammar" done={steps.length} total={steps.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="grammar"
          finish={run.finish}
          error={error}
          summary={`${run.right} of ${run.asked} exercises right on the first try.`}
        />
      </>
    );
  }

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title="Grammar"
        done={index}
        total={steps.length}
        error={error}
        pickedUp={run.pickedUp}
      />
      {step.kind === "teach" ? (
        <Teach key={step.point.id} point={step.point} onNext={run.pass} />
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
          chapterId={chapterId}
          onDone={(correct, typed, graderSaid) =>
            answered(step.exercise, correct, typed, graderSaid)
          }
        />
      )}
    </>
  );
}

function Teach({ point, onNext }: { point: GrammarPoint; onNext: () => void }) {
  const spoken = spokenText(point.exampleKorean);
  const id = useId();
  return (
    <div>
      <div id={id}>
        <p className={eyebrow}>Pattern</p>
        <h2 lang={hasHangul(point.title) ? "ko" : undefined} className="mt-1 text-2xl font-semibold">
          {point.title}
        </h2>
        <p className="mt-3 leading-relaxed text-stone-700 dark:text-stone-300">
          <Mixed>{point.explanation}</Mixed>
        </p>
      </div>

      <div className="mt-5 rounded-lg border border-stone-300 bg-white px-5 py-4 dark:border-stone-700 dark:bg-stone-900">
        <p className={eyebrow}>Example</p>
        <div className="mt-2 flex items-center gap-2">
          <p lang="ko" className="text-xl">
            {point.exampleKorean}
          </p>
          {spoken && <SpeakButton text={spoken} />}
        </div>
        <p className="mt-1 text-stone-600 dark:text-stone-400">{point.exampleEnglish}</p>
      </div>

      <StepButton top onStep={onNext} describedBy={id} className="mt-5">
        Practice this
      </StepButton>
    </div>
  );
}

/**
 * Click an item, then its match on the other side, starting from either. A
 * pair that is wrong flashes and releases rather than sticking, and the exercise is scored correct only if it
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

  const [picked, setPicked] = useState<{ side: "left" | "right"; text: string } | null>(null);
  const [matched, setMatched] = useState<Set<string>>(new Set());
  // The pair that did not match flashes briefly; the message about it stays
  // until the next pick, long enough to read.
  const [wrong, setWrong] = useState<{ left: string; right: string } | null>(null);
  const [missed, setMissed] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const flash = useRef<number | undefined>(undefined);
  // The latest right pair, said aloud; on screen the ticks show it.
  const [last, setLast] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);

  // Focus starts on the question, as it does for every other kind.
  useEffect(() => {
    heading.current?.focus();
    return () => window.clearTimeout(flash.current);
  }, []);

  const complete = matched.size === pairs.length && pairs.length > 0;

  function choose(side: "left" | "right", text: string) {
    setMissed(false);
    if (!picked || picked.side === side) {
      setPicked({ side, text });
      return;
    }
    const left = side === "left" ? text : picked.text;
    const right = side === "right" ? text : picked.text;
    if (pairs.some(([l, r]) => l === left && r === right)) {
      setMatched((m) => new Set(m).add(left));
      setLast(`${left}, ${right}`);
      setPicked(null);
      setWrong(null);
      return;
    }
    setMistakes((n) => n + 1);
    setMissed(true);
    setWrong({ left, right });
    window.clearTimeout(flash.current);
    flash.current = window.setTimeout(() => setWrong(null), 500);
    setPicked(null);
  }

  const isPicked = (side: "left" | "right", text: string) =>
    picked?.side === side && picked.text === text;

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

  // Its room is kept while the pair is open, so a match never re-wraps a tile
  // and shifts the ones below it.
  const tick = (done: boolean) => (
    <span
      aria-hidden="true"
      className={`ml-auto shrink-0 ${done ? "" : "invisible"} text-sm text-green-700 dark:text-green-400`}
    >
      ✓
    </span>
  );

  return (
    <div>
      <p className={eyebrow}>Match</p>
      <h2
        ref={heading}
        tabIndex={-1}
        lang={hasHangul(exercise.prompt) ? "ko" : undefined}
        className="mt-1 text-lg font-medium focus:outline-none"
      >
        {exercise.prompt}
      </h2>
      <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
        Pick two items that match.
      </p>

      <div className="mt-5 grid grid-cols-2 gap-3">
        <div className="space-y-2">
          {pairs.map(([left]) => {
            const done = matched.has(left);
            return (
              <button
                key={left}
                type="button"
                aria-pressed={isPicked("left", left)}
                // aria-disabled, not disabled: a matched item keeps focus
                // instead of dropping it to the page.
                aria-disabled={done || undefined}
                onClick={() => {
                  if (!done) choose("left", left);
                }}
                className={item(
                  done
                    ? "matched"
                    : isPicked("left", left)
                      ? "picked"
                      : wrong?.left === left
                        ? "wrong"
                        : "idle",
                )}
              >
                <span lang={hasHangul(left) ? "ko" : undefined} className="min-w-0 break-words">
                  {left}
                </span>
                {tick(done)}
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
                aria-pressed={isPicked("right", right)}
                aria-disabled={done || undefined}
                onClick={() => {
                  if (!done) choose("right", right);
                }}
                className={item(
                  done
                    ? "matched"
                    : isPicked("right", right)
                      ? "picked"
                      : wrong?.right === right
                        ? "wrong"
                        : "idle",
                )}
              >
                <span lang={hasHangul(right) ? "ko" : undefined} className="min-w-0 break-words">
                  {right}
                </span>
                {tick(done)}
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
        ) : missed ? (
          <p className="text-sm text-red-700 dark:text-red-400">Not a match. Try again.</p>
        ) : (
          last && (
            <p className="sr-only">
              Matched: <Mixed>{last}</Mixed>
            </p>
          )
        )}
      </div>

      {complete && (
        <StepButton onStep={() => onDone(mistakes === 0)} className="mt-3">
          Continue
        </StepButton>
      )}
    </div>
  );
}

function FillBlank({
  exercise,
  chapterId,
  onDone,
}: {
  exercise: Exercise;
  chapterId: number;
  onDone: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  return (
    <TypedAnswer
      label={exercise.payload?.speak ? "Listen and write" : "Fill in the blank"}
      prompt={exercise.prompt}
      accepted={exercise.answer}
      extras={<PromptExtras payload={exercise.payload} chapterId={chapterId} />}
      placeholder="___"
      promptClass="mt-2 text-2xl"
      inputClass="text-xl"
      onDone={onDone}
      verdict={(outcome) =>
        outcome === "right" ? (
          "Correct."
        ) : (
          <>
            {missLead(outcome)}
            <span lang="ko" className="text-stone-800 dark:text-stone-200">
              {exercise.answer.join(" / ")}
            </span>
          </>
        )
      }
    />
  );
}
