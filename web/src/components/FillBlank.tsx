import type { Exercise } from "../api";
import { TypedAnswer } from "./TypedAnswer";

/**
 * A fill-in-the-blank exercise, or a sound to be written down. A lesson's
 * patterns and practice ask it the same way.
 */
export function FillBlank({
  exercise,
  chapterId,
  onSkip,
  onDone,
}: {
  exercise: Pick<Exercise, "prompt" | "answer" | "payload" | "english">;
  chapterId: number;
  /** Moves past one whose sound will not play, with nothing recorded. */
  onSkip: () => void;
  onDone: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  return (
    <TypedAnswer
      label={exercise.payload?.speak ? "Listen and write" : "Fill in the blank"}
      prompt={exercise.prompt}
      accepted={exercise.answer}
      english={exercise.english}
      extras={{ payload: exercise.payload, chapterId }}
      onSkip={onSkip}
      onDone={onDone}
    />
  );
}
