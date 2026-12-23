import { useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams } from "react-router";

import { api, type Exercise, type Figure as FigureSpec } from "../api";
import { Figure } from "../components/Figure";
import {
  GoOver,
  ModuleDone,
  ModuleFrame,
  ModuleHeader,
  NO_VOICE,
  SpeakButton,
} from "../components/Module";
import { useSpeech } from "../speech";
import { Dock, isChapterId, Stage, StepButton } from "../components/Page";
import { byEar, Pick } from "../components/Pick";
import { chartsBefore, MOST_AGAIN, stillMissed } from "../ear";
import { stepName } from "../modules";
import { turnKey, turnsOf, type Line, type Turn } from "../place";
import { useLine, usePickup, useStopwatch, type Pickup } from "../study";

const keyOf = (sound: Exercise) => `exercise:${sound.id}`;

/**
 * Letters by ear. The lesson's close pairs, in the order they are written,
 * easiest first. The part of its chart a pair needs comes right before it, to
 * press and hear, so nobody is asked to tell apart two sounds they have never
 * been shown. A sound that was missed comes back at the end, twice at the most:
 * the first try decides the score, and the rest is for learning it.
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
  const sounds = useMemo(() => (exercises.data ?? []).filter(byEar), [exercises.data]);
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
        sounds.length === 0
          ? "This lesson has no letters to tell apart."
          : speech.available
            ? undefined
            : NO_VOICE
      }
    >
      <Run
        key={pickup.round}
        chapterId={chapterId}
        figure={chapter.data?.figures[0]}
        sounds={sounds}
        pickup={pickup}
      />
    </ModuleFrame>
  );
}

function Run({
  chapterId,
  figure,
  sounds,
  pickup,
}: {
  chapterId: number;
  figure: FigureSpec | undefined;
  sounds: Exercise[];
  pickup: Pickup<Line>;
}) {
  const live = turnsOf(pickup.saved?.state ?? { items: [], marks: [] }, sounds, keyOf);
  const run = useLine<Turn<Exercise>, object>({ mode: "listen", chapterId }, pickup, live, {
    keyOf: ({ item, again }) => turnKey(keyOf(item), again),
    extra: {},
  });
  const { items: turns, index, marks, progress, error } = run;
  const [charts] = useState(() =>
    chartsBefore(figure, turns.map(({ item }) => item.payload?.choices ?? [])),
  );
  // The question whose chart has been heard. Not kept: whoever comes back to a
  // question right after its chart is shown it again.
  const [heard, setHeard] = useState(-1);
  const watch = useStopwatch();
  const turn = turns[index];

  if (!turn) {
    const first = marks.filter((mark, i) => mark !== null && turns[i]!.again === 0);
    const missed = stillMissed(turns, marks);
    return (
      <>
        <ModuleHeader chapterId={chapterId} title={stepName("listen")} {...progress} />
        <ModuleDone
          chapterId={chapterId}
          mode="listen"
          finish={run.finish}
          error={error}
          summary={
            <>
              <p>
                {first.filter(Boolean).length} of {first.length} sounds right on the first try.
              </p>
              {missed.length > 0 && <HearAgain sounds={missed} />}
            </>
          }
        />
      </>
    );
  }

  const { item: sound, again } = turn;
  const chart = heard === index ? null : charts[index];
  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title={stepName("listen")}
        {...progress}
        again={again > 0}
        error={error}
        pickedUp={run.pickedUp}
      />
      {chart ? (
        <>
          <Stage high cue={<h2>Hear them first</h2>}>
            <p className="mb-5 text-quiet">Tap each one to play it.</p>
            <div className="w-full text-left">
              <Figure figure={chart} compact />
            </div>
          </Stage>
          <Dock>
            <StepButton
              top
              onStep={() => {
                setHeard(index);
                watch.reset();
              }}
            >
              Start
            </StepButton>
          </Dock>
        </>
      ) : (
        <Pick
          key={index}
          question={sound}
          onSkip={() => run.pass()}
          onDone={(correct, picked) => {
            run.answer(
              {
                itemType: "exercise",
                itemId: sound.id,
                stage: "mc",
                correct,
                originalCorrect: correct,
                userAnswer: picked,
                elapsedMs: watch.elapsed(),
              },
              { again: correct || again === MOST_AGAIN ? undefined : { item: sound, again: again + 1 } },
            );
            watch.reset();
          }}
        />
      )}
    </>
  );
}

/** The sounds never told apart in this run, side by side to press. */
function HearAgain({ sounds }: { sounds: Exercise[] }) {
  return (
    <GoOver title="Worth hearing again">
      {sounds.map((sound) => (
        <li key={sound.id} className="flex min-h-14 flex-wrap items-center gap-x-10 border-b border-line px-3 py-1">
          {sound.payload?.choices?.map((choice) => (
            <SpeakButton
              key={choice}
              text={choice}
              named
              label={
                <>
                  <span className="sr-only">Play </span>
                  <span lang="ko" className="text-2xl font-medium">
                    {choice}
                  </span>
                </>
              }
            />
          ))}
        </li>
      ))}
    </GoOver>
  );
}
