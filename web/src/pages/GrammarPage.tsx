import { useQueries } from "@tanstack/react-query";
import { useId, useMemo } from "react";
import { useNavigate, useParams } from "react-router";

import { spokenText } from "../answers";
import { api, type Exercise, type GrammarPoint } from "../api";
import { Ask } from "../components/Ask";
import { Missed } from "../components/Missed";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { useSpeech } from "../speech";
import { Dock, isChapterId, Mixed, PatternTitle, quietButton, Stage, StepButton } from "../components/Page";
import { byEar } from "../components/Pick";
import { canAsk } from "../components/PromptExtras";
import { sentences } from "../explain";
import { stepName } from "../modules";
import { firstTries, turnAfter, turnKey, turnsOf, type Key, type Line, type Turn } from "../place";
import { isSecondClick } from "../step";
import { useLine, usePickup, useStopwatch, type Pickup } from "../study";

/**
 * One step of the module: either a point's explanation and worked example, or
 * one exercise. Flattened up front so progress is a position in a list rather
 * than three nested indices.
 */
type Step =
  | { kind: "teach"; point: GrammarPoint; exercise?: undefined }
  | { kind: "exercise"; exercise: Exercise; /** See Ask. */ tiles: boolean };

const stepKey = (step: Step): Key =>
  step.kind === "teach" ? `teach:${step.point.id}` : `exercise:${step.exercise.id}`;

/**
 * Order within a point: the example first, then matching and picking, then
 * fill-in-blank, then sentences to put together. What is told apart by ear is
 * left to its own step. Recognition before production — clicking a pair is a
 * cheaper way to find out you have not understood the pattern than typing a wrong
 * ending.
 *
 * The last of a point's sentences is kept for the end of the run, where they are
 * written whole, one of each pattern: by then the pattern is a while ago, and
 * nothing on screen says which one it is.
 */
function plan(points: GrammarPoint[], exercises: Exercise[]): Step[] {
  const steps: Step[] = [];
  const written: Exercise[] = [];
  const used = new Set<number>();
  const add = (exercise: Exercise, tiles = false) => {
    steps.push({ kind: "exercise", exercise, tiles });
    used.add(exercise.id);
  };

  for (const point of points) {
    steps.push({ kind: "teach", point });
    for (const kind of ["matching", "pick", "fill_blank", "sentence"] as const) {
      const own = exercises.filter((e) => e.grammarPointSlug === point.slug && e.kind === kind);
      if (kind === "sentence" && own.length > 1) written.push(own.pop()!);
      for (const e of own) add(e, kind === "sentence");
    }
  }
  // Exercises attributed to no point come after them, as mixed review.
  for (const e of exercises) {
    if (!used.has(e.id) && !written.includes(e)) add(e);
  }
  for (const e of written) add(e);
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
            exercises.data.filter((e) => canAsk(e.payload, speech.listening) && !byEar(e)),
          )
        : [],
    [grammar.data, exercises.data, speech.listening],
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
  const run = useLine<Turn<Step>, object>(
    { mode: "grammar", chapterId },
    pickup,
    turnsOf(pickup.saved?.state, planned, stepKey),
    { keyOf: ({ item, again }) => turnKey(stepKey(item), again), extra: {} },
  );
  const { items: turns, index, progress, error } = run;
  const watch = useStopwatch();
  const navigate = useNavigate();
  const turn = turns[index];

  if (!turn) {
    const first = firstTries(turns, run.marks);
    const missed = first.filter((t) => !t.right).flatMap((t) => t.item.exercise ?? []);
    return (
      <>
        <ModuleHeader chapterId={chapterId} title={stepName("grammar")} {...progress} />
        <ModuleDone
          chapterId={chapterId}
          mode="grammar"
          finish={run.finish}
          error={error}
          summary={
            <>
              <p>
                {first.length - missed.length} of {first.length} exercises right on the first try.
              </p>
              <Missed items={missed} />
            </>
          }
        />
      </>
    );
  }

  const { item: step, again } = turn;
  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title={stepName("grammar")}
        {...progress}
        again={again > 0}
        error={error}
        pickedUp={run.pickedUp}
      />
      {step.kind === "teach" ? (
        <Teach
          key={index}
          point={step.point}
          onNext={run.pass}
          // A new pattern is a good place to stop, once there is one behind it.
          onStop={index > 0 ? () => void navigate(`/chapters/${chapterId}`) : undefined}
        />
      ) : (
        <Ask
          key={index}
          exercise={step.exercise}
          chapterId={chapterId}
          tiles={step.tiles}
          onSkip={() => {
            run.pass();
            watch.reset();
          }}
          onDone={(given) => {
            run.answer(
              { itemType: "exercise", itemId: step.exercise.id, ...given, elapsedMs: watch.elapsed() },
              { again: turnAfter(turn, given.correct) },
            );
            watch.reset();
          }}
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
function Teach({ point, onNext, onStop }: { point: GrammarPoint; onNext: () => void; onStop?: () => void }) {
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
        {onStop && (
          <button type="button" onClick={(e) => !isSecondClick(e) && onStop()} className={quietButton}>
            Stop here for now
          </button>
        )}
      </Dock>
    </>
  );
}
