import { useQuery } from "@tanstack/react-query";

import { api, type ExercisePayload } from "../api";
import { Figure } from "./Figure";
import { SpeakButton } from "./Module";

/**
 * What an exercise shows besides its prompt: a sound to listen to (dictation,
 * letter recognition) and the figure it is answered from (a map for location
 * questions, a family tree for kinship). Renders nothing for plain drills.
 */
export function PromptExtras({ payload, chapterId }: { payload: ExercisePayload | null | undefined; chapterId: number }) {
  const wantsFigure = Boolean(payload?.figure);
  const chapter = useQuery({
    queryKey: ["chapter", chapterId],
    queryFn: () => api.chapter(chapterId),
    enabled: wantsFigure && Number.isFinite(chapterId),
  });
  if (!payload?.speak && !wantsFigure) return null;
  const figure = chapter.data?.figures.find((f) => f.id === payload?.figure);
  return (
    <div className="mt-4 space-y-4">
      {payload?.speak && (
        <div className="flex items-center gap-3">
          <SpeakButton text={payload.speak} large />
          <span className="text-sm text-stone-500">Play, then write what you hear</span>
        </div>
      )}
      {figure && <Figure figure={figure} compact />}
    </div>
  );
}
