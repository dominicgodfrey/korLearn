import { useQueries } from "@tanstack/react-query";
import { useMemo } from "react";
import { useParams } from "react-router";

import { api, type Exercise, type Figure as FigureSpec } from "../api";
import { Figure } from "../components/Figure";
import { ModuleDone, ModuleFrame, ModuleHeader, NO_VOICE } from "../components/Module";
import { useSpeech } from "../speech";
import { Dock, isChapterId, Stage, StepButton } from "../components/Page";
import { byEar, Pick } from "../components/Pick";
import type { Key, Line } from "../place";
import { useLine, usePickup, useStopwatch, type Pickup } from "../study";

/** The lesson's chart to listen through first, or one sound to pick out. */
type Step = { kind: "chart"; figure: FigureSpec } | { kind: "pick"; exercise: Exercise };

const stepKey = (step: Step): Key =>
  step.kind === "chart" ? `chart:${step.figure.id}` : `exercise:${step.exercise.id}`;

/**
 * Letters by ear. The lesson's own chart comes first, to press and hear, so
 * nobody is asked to tell apart two sounds they have never been shown. Then the
 * lesson's close pairs, in the order they are written, easiest first.
 */
export function ListenPage() {
  const chapterId = Number(useParams().id);
  const enabled = isChapterId(chapterId);
  const [chapter, exercises] = useQueries({
    queries: [
      { queryKey: ["chapter", chapterId], queryFn: () => api.chapter(chapterId), enabled },
      { queryKey: ["exercises", chapterId], queryFn: () => api.exercises(chapterId), enabled },
    ],
  });
  const speech = useSpeech();
  const steps = useMemo<Step[]>(() => {
    const picks = (exercises.data ?? []).filter(byEar);
    const [figure] = chapter.data?.figures ?? [];
    return [
      ...(figure && picks.length > 0 ? [{ kind: "chart" as const, figure }] : []),
      ...picks.map((exercise) => ({ kind: "pick" as const, exercise })),
    ];
  }, [chapter.data, exercises.data]);
  const pickup = usePickup<Line>({ mode: "listen", chapterId }, enabled);

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={chapter.isPending || exercises.isPending || !speech.known || pickup.isPending}
      error={
        (!chapter.data && chapter.error) ||
        (!exercises.data && exercises.error) ||
        pickup.error ||
        null
      }
      empty={
        steps.length === 0
          ? "This lesson has no letters to tell apart."
          : speech.available
            ? undefined
            : NO_VOICE
      }
    >
      <Run key={pickup.round} chapterId={chapterId} steps={steps} pickup={pickup} />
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
  const run = useLine({ mode: "listen", chapterId }, pickup, planned, { keyOf: stepKey, extra: {} });
  const { items: steps, index, error } = run;
  const watch = useStopwatch();
  const step = steps[index];

  if (!step) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Letters by ear" done={steps.length} total={steps.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="listen"
          finish={run.finish}
          error={error}
          summary={`${run.right} of ${run.asked} sounds right on the first try.`}
        />
      </>
    );
  }

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title="Letters by ear"
        done={index}
        total={steps.length}
        error={error}
        pickedUp={run.pickedUp}
      />
      {step.kind === "chart" ? (
        <>
          <Stage high cue={<h2>Hear them first</h2>}>
            <p className="mb-5 text-quiet">Tap each one to play it.</p>
            <div className="w-full text-left">
              <Figure figure={step.figure} compact />
            </div>
          </Stage>
          <Dock>
            <StepButton
              top
              onStep={() => {
                run.pass();
                watch.reset();
              }}
            >
              Start
            </StepButton>
          </Dock>
        </>
      ) : (
        <Pick
          key={step.exercise.id}
          question={step.exercise}
          onSkip={() => run.pass()}
          onDone={(correct, picked) => {
            run.answer({
              itemType: "exercise",
              itemId: step.exercise.id,
              stage: "mc",
              correct,
              originalCorrect: correct,
              userAnswer: picked,
              elapsedMs: watch.elapsed(),
            });
            watch.reset();
          }}
        />
      )}
    </>
  );
}
