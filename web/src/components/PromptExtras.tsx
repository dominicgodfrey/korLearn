import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { api, type ExercisePayload } from "../api";
import { Figure } from "./Figure";
import { SpeakButton, useSpeech } from "./Module";
import { isChapterId, Loading } from "./Page";

/**
 * Whether an exercise can be asked at all. A listening drill nobody can hear
 * is a blank with no clue: leaving it unanswered would score as a miss and
 * mark the skill weak, so without audio it is left out of the run.
 */
export function canAsk(payload: ExercisePayload | null | undefined, audio: boolean): boolean {
  return audio || !payload?.speak;
}

function NoAudio() {
  return (
    <p role="status" className="text-sm text-stone-500 dark:text-stone-400">
      Audio isn&rsquo;t available right now, so this one can&rsquo;t be heard. Check your answer to
      see what it was.
    </p>
  );
}

/**
 * What an exercise shows besides its prompt: a sound to listen to (dictation,
 * letter recognition) and the figure it is answered from (a map for location
 * questions, a family tree for kinship). Renders nothing for plain drills.
 */
export function PromptExtras({
  payload,
  chapterId,
}: {
  payload: ExercisePayload | null | undefined;
  chapterId: number;
}) {
  const speech = useSpeech();
  const [silent, setSilent] = useState(false);
  const wantsFigure = Boolean(payload?.figure);
  const chapter = useQuery({
    queryKey: ["chapter", chapterId],
    queryFn: () => api.chapter(chapterId),
    enabled: wantsFigure && isChapterId(chapterId),
  });
  if (!payload?.speak && !wantsFigure) return null;
  const figure = chapter.data?.figures.find((f) => f.id === payload?.figure);
  return (
    <div className="mt-4 space-y-4">
      {payload?.speak &&
        (speech.known && !speech.available ? (
          <NoAudio />
        ) : (
          <div className="flex items-center gap-3">
            {/* A label that does not name the text: here the text is the
                answer, and the button's name would give it away. */}
            <SpeakButton
              text={payload.speak}
              label="Play the sound"
              large
              onPlayed={(ok) => setSilent(!ok)}
            />
            {silent ? (
              <NoAudio />
            ) : (
              <span className="text-sm text-stone-500 dark:text-stone-400">
                Play, then write what you hear
              </span>
            )}
          </div>
        ))}
      {chapter.isLoading && <Loading what="figure" />}
      {figure && <Figure figure={figure} compact />}
    </div>
  );
}
