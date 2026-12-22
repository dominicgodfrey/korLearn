import { useQueries } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useParams } from "react-router";

import { spokenText } from "../answers";
import { api, type Exercise, type GrammarPoint } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { useSpeech } from "../speech";
import { Dock, isChapterId, Mixed, PatternTitle, Stage, StepButton } from "../components/Page";
import { byEar, Pick } from "../components/Pick";
import { canAsk, PromptExtras } from "../components/PromptExtras";
import { TypedAnswer } from "../components/TypedAnswer";
import { sentences } from "../explain";
import type { Key, Line } from "../place";
import { isSecondClick } from "../step";
import { langOf, shuffle, useLine, usePickup, useStopwatch, type Pickup } from "../study";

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
 * Order within a point: the example first, then matching and picking, then
 * fill-in-blank. What is told apart by ear is left to its own step.
 * Recognition before production — clicking a pair is a cheaper way to find out
 * you have not understood the pattern than typing a wrong ending.
 */
function plan(points: GrammarPoint[], exercises: Exercise[]): Step[] {
  const steps: Step[] = [];
  const used = new Set<number>();

  for (const point of points) {
    steps.push({ kind: "teach", point });
    for (const kind of ["matching", "pick", "fill_blank"] as const) {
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
        ? plan(
            grammar.data,
            exercises.data.filter((e) => canAsk(e.payload, speech.available) && !byEar(e)),
          )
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
      // Matching and picking are recognition, typing an ending is production.
      // Recording which rung it was keeps first-try accuracy comparable per
      // stage.
      stage: exercise.kind === "fill_blank" ? "typed" : "mc",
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
      ) : step.exercise.kind === "pick" ? (
        <Pick
          key={step.exercise.id}
          question={step.exercise}
          onDone={(correct, picked) => answered(step.exercise, correct, picked, correct)}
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

/**
 * A pattern, to be read: the Korean it is about, the sentence that says what it
 * is, and an example to say aloud, all in sight at once. The rest of the
 * explanation follows whole, but sentence by sentence, since a paragraph of it
 * is a wall on a phone.
 */
function Teach({ point, onNext }: { point: GrammarPoint; onNext: () => void }) {
  const spoken = spokenText(point.exampleKorean);
  const [first = "", ...rest] = sentences(point.explanation);
  const id = useId();
  return (
    <>
      <Stage high>
        <div className="w-full text-left">
          <div id={id}>
            <h2>
              <PatternTitle title={point.title} />
            </h2>
            <p className="mt-4 text-xl leading-snug">
              <Mixed>{first}</Mixed>
            </p>
          </div>

          <div className="mt-5 flex items-center gap-4 border-y border-line py-4">
            <div className="grow">
              <p lang="ko" className="text-2xl font-medium leading-snug sm:text-[1.75rem]">
                {point.exampleKorean}
              </p>
              <p className="mt-1 text-[1.0625rem] text-quiet">{point.exampleEnglish}</p>
            </div>
            {spoken && <SpeakButton text={spoken} />}
          </div>

          <div id={`${id}-more`} className="mt-5 space-y-3 text-[1.0625rem] leading-relaxed">
            {rest.map((sentence) => (
              <p key={sentence}>
                <Mixed>{sentence}</Mixed>
              </p>
            ))}
          </div>
        </div>
      </Stage>
      <Dock>
        <StepButton top onStep={onNext} describedBy={`${id} ${id}-more`}>
          Practice this
        </StepButton>
      </Dock>
    </>
  );
}

type Side = "left" | "right";

/** Where an item of a matching exercise is: its column, and its row in it. */
interface Spot {
  side: Side;
  row: number;
}

/**
 * Tap an item, then its match on the other side, starting from either. A right
 * pair is joined by a line and stays; a wrong one lets go and says so. It is
 * scored correct only if it was completed without a single wrong pair —
 * otherwise "matching" would score 100% for anyone willing to tap every
 * combination.
 */
export function Matching({
  exercise,
  onDone,
}: {
  exercise: Exercise;
  onDone: (correct: boolean) => void;
}) {
  const pairs = useMemo(() => exercise.payload?.pairs ?? [], [exercise]);
  const lefts = pairs.map(([l]) => l);
  const rights = useMemo(() => shuffle(pairs.map(([, r]) => r)), [pairs]);
  const texts = { left: lefts, right: rights };
  /** The row of an item's match, on the other side. */
  const matchOf = ({ side, row }: Spot) =>
    side === "left"
      ? rights.indexOf(pairs[row]![1])
      : pairs.findIndex(([, r]) => r === rights[row]);

  const [picked, setPicked] = useState<Spot | null>(null);
  // Matched pairs, by their row on the left.
  const [matched, setMatched] = useState<number[]>([]);
  // The pair that did not match is marked briefly; the message about it stays
  // until the next pick, long enough to read.
  const [wrong, setWrong] = useState<{ left: number; right: number } | null>(null);
  const [missed, setMissed] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const flash = useRef<number | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const items = useRef<Record<Side, (HTMLButtonElement | null)[]>>({ left: [], right: [] });

  // Focus starts on the question, as it does for every other kind.
  useEffect(() => {
    heading.current?.focus();
    return () => window.clearTimeout(flash.current);
  }, []);

  const complete = matched.length === pairs.length && pairs.length > 0;
  const isDone = (spot: Spot) => matched.includes(spot.side === "left" ? spot.row : matchOf(spot));
  const isPicked = (spot: Spot) => picked?.side === spot.side && picked.row === spot.row;

  function choose(spot: Spot) {
    if (isDone(spot)) return;
    setMissed(false);
    if (!picked || picked.side === spot.side) {
      setPicked(isPicked(spot) ? null : spot);
      return;
    }
    setPicked(null);
    const pair = { [spot.side]: spot.row, [picked.side]: picked.row } as Record<Side, number>;
    if (matchOf(spot) === picked.row) {
      setMatched((m) => [...m, pair.left]);
      setWrong(null);
      return;
    }
    setMistakes((n) => n + 1);
    setMissed(true);
    setWrong(pair);
    window.clearTimeout(flash.current);
    flash.current = window.setTimeout(() => setWrong(null), 600);
  }

  // The arrows move between items the way they look on screen. Tab still goes
  // through them all.
  function onArrow(e: KeyboardEvent, { side, row }: Spot) {
    const to =
      e.key === "ArrowDown"
        ? items.current[side][row + 1]
        : e.key === "ArrowUp"
          ? items.current[side][row - 1]
          : e.key === "ArrowRight" || e.key === "ArrowLeft"
            ? items.current[e.key === "ArrowRight" ? "right" : "left"][row]
            : undefined;
    if (!to) return;
    e.preventDefault();
    to.focus();
  }

  const last = matched.at(-1);
  const column = (side: Side) => (
    // Rows of one height on both sides, whatever wraps, so a line between two
    // of them is drawn from their positions alone.
    <div className="grid auto-rows-fr">
      {texts[side].map((text, row) => {
        const spot = { side, row };
        const done = isDone(spot);
        const look = done
          ? "border-good"
          : isPicked(spot)
            ? "border-ink bg-ink text-on-ink"
            : wrong?.[side] === row
              ? "border-bad bg-bad-soft text-bad"
              : "border-edge hover:border-ink active:bg-soft";
        return (
          <div key={text} className="flex py-1">
            <button
              ref={(el) => {
                items.current[side][row] = el;
              }}
              type="button"
              aria-pressed={isPicked(spot)}
              // aria-disabled, not disabled: a matched item keeps focus instead
              // of dropping it to the page.
              aria-disabled={done || undefined}
              onClick={(e) => !isSecondClick(e) && choose(spot)}
              onKeyDown={(e) => onArrow(e, spot)}
              className={`flex min-h-12 w-full min-w-0 items-center justify-center rounded-[10px] border px-2 py-1.5 text-center leading-snug transition-colors ${look}`}
            >
              <span lang={langOf(text)} className={`min-w-0 break-words ${langOf(text) ? "text-2xl" : "text-[1.0625rem]"}`}>
                {text}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <Stage
        high
        cue={
          <h2 ref={heading} tabIndex={-1} className="focus:outline-none">
            <Mixed>{exercise.prompt}</Mixed>
          </h2>
        }
      >
        <p className="text-quiet">Choose one from each side.</p>
        <div className="mt-6 grid w-full grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,1fr)]">
          {column("left")}
          <div className="relative">
            <svg
              aria-hidden="true"
              viewBox={`0 0 1 ${pairs.length}`}
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full"
            >
              {matched.map((row) => (
                <line
                  key={row}
                  x1={0}
                  y1={row + 0.5}
                  x2={1}
                  y2={matchOf({ side: "left", row }) + 0.5}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={2}
                  className="stroke-good"
                />
              ))}
            </svg>
          </div>
          {column("right")}
        </div>
      </Stage>

      <Dock>
        {/* Its room is kept, so nothing moves when there is something to say. */}
        <div role="status" className="flex min-h-11 items-center">
          {complete ? (
            <p>
              {mistakes === 0
                ? "All matched, no mistakes."
                : `All matched, after ${mistakes} wrong ${mistakes === 1 ? "pick" : "picks"}.`}
            </p>
          ) : missed ? (
            <p className="text-bad">Not a match. Try again.</p>
          ) : (
            last !== undefined && (
              // On screen the line between them says it.
              <p className="sr-only">
                Matched: <Mixed>{pairs[last]!.join(", ")}</Mixed>
              </p>
            )
          )}
        </div>
        <div className="flex min-h-14 w-full justify-center">
          {complete && <StepButton onStep={() => onDone(mistakes === 0)}>Continue</StepButton>}
        </div>
      </Dock>
    </>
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
      onDone={onDone}
    />
  );
}
