import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { api, type ExercisePayload } from "../api";
import { mayAutoplay, speak, stopAudio } from "../audio";
import { Figure } from "./Figure";
import { Icon, PLAY } from "./Icon";
import { useSpeech } from "../speech";
import { isChapterId, Loading, quietButton } from "./Page";

/**
 * Whether an exercise can be asked at all. A listening drill nobody can hear
 * is a blank with no clue: leaving it unanswered would score as a miss and
 * mark the skill weak, so without audio it is left out of the run.
 */
export function canAsk(payload: ExercisePayload | null | undefined, audio: boolean): boolean {
  return audio || !payload?.speak;
}

export interface Extras {
  payload: ExercisePayload | null | undefined;
  chapterId: number;
}

/**
 * What an exercise shows besides its prompt: a sound to listen to (dictation,
 * letter recognition) and the figure it is answered from (a map for location
 * questions, a family tree for kinship). Renders nothing for plain drills.
 */
export function PromptExtras({
  payload,
  chapterId,
  onSound,
}: Extras & {
  /** Told whether the sound can be heard, each time that turns out. */
  onSound: (heard: boolean) => void;
}) {
  const wantsFigure = Boolean(payload?.figure);
  const chapter = useQuery({
    queryKey: ["chapter", chapterId],
    queryFn: () => api.chapter(chapterId),
    enabled: wantsFigure && isChapterId(chapterId),
  });
  if (!payload?.speak && !wantsFigure) return null;
  const figure = chapter.data?.figures.find((f) => f.id === payload?.figure);
  return (
    <div className="mt-4 w-full space-y-4 sm:mt-2">
      {payload?.speak && <Listen text={payload.speak} onSound={onSound} />}
      {chapter.isLoading && <Loading what="figure" />}
      {figure && <Figure figure={figure} compact />}
    </div>
  );
}

/**
 * The sound a question is about. It plays by itself as the question opens, so
 * a run of these is heard, written and checked without reaching for the button
 * each time. A browser only allows that on a page something was pressed on, so
 * after a reload the first one waits for the button.
 */
function Listen({ text, onSound }: { text: string; onSound: (heard: boolean) => void }) {
  const { known, available, sidecar } = useSpeech();
  const [failed, setFailed] = useState(false);
  const silent = failed || (known && !available);

  function play(slow = false) {
    setFailed(false);
    void speak(text, { sidecar, slow }).then((ok) => setFailed(!ok));
  }

  useEffect(() => {
    if (available && mayAutoplay()) play();
    return stopAudio;
    // Once, as it opens: a voice that turns up later must not speak up unasked.
  }, []);
  useEffect(() => onSound(!silent), [silent]);

  return (
    <div className="flex flex-col items-center">
      {available && (
        <>
          <button
            type="button"
            // Focus stays in the field being typed into, and with it the
            // phone's keyboard.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => play()}
            // Named for what it does and not for what it says, since what it
            // says is the answer.
            aria-label="Play the sound"
            className="flex h-24 w-24 items-center justify-center rounded-full border border-edge transition-colors hover:border-ink hover:bg-soft active:bg-bar"
          >
            <Icon d={PLAY} size={40} />
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => play(true)}
            className={`${quietButton} mt-1`}
          >
            Play it slower
          </button>
        </>
      )}
      <p role="status" className="max-w-[26rem] text-center text-quiet sm:min-h-6">
        {silent &&
          (available ? (
            <>That sound didn&rsquo;t play. Try it again.</>
          ) : (
            <>There is no sound right now, so this one can&rsquo;t be heard.</>
          ))}
      </p>
    </div>
  );
}
