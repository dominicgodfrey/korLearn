import { useQuery } from "@tanstack/react-query";

import { api, type ExercisePayload } from "../api";
import { Figure } from "./Figure";
import { SpeakButton, useSpeech } from "./Module";
import { isChapterId, Loading } from "./Page";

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
          <p className="text-sm text-stone-500 dark:text-stone-400">
            Audio isn&rsquo;t available right now, so this one can&rsquo;t be heard. Check your
            answer to see what it was.
          </p>
        ) : (
          <div className="flex items-center gap-3">
            {/* A label that does not name the text: here the text is the
                answer, and the button's name would give it away. */}
            <SpeakButton text={payload.speak} label="Play the sound" large />
            <span className="text-sm text-stone-500 dark:text-stone-400">
              Play, then write what you hear
            </span>
          </div>
        ))}
      {chapter.isLoading && <Loading what="figure" />}
      {figure && <Figure figure={figure} compact />}
    </div>
  );
}
