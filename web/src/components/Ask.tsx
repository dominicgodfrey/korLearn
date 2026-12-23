import type { AttemptInput, Exercise } from "../api";
import { asAsked } from "../sentence";
import { Matching } from "./Matching";
import { Pick as PickOne } from "./Pick";
import { SentenceTiles } from "./SentenceTiles";
import { TypedAnswer } from "./TypedAnswer";

/** How a question went, as it is recorded. */
export type Given = Pick<AttemptInput, "stage" | "correct" | "originalCorrect" | "userAnswer">;

/**
 * One exercise of any kind. A lesson's patterns, practice and review all ask it
 * here, the same way. Matching, picking and putting tiles in order are
 * recognition and writing is production: which of them it was goes with the
 * answer, so that first tries stay comparable.
 */
export function Ask({
  exercise,
  chapterId,
  tiles = false,
  onSkip,
  onDone,
}: {
  exercise: Pick<Exercise, "kind" | "prompt" | "answer" | "payload" | "english">;
  chapterId: number;
  /** A sentence is put together from its words rather than written. */
  tiles?: boolean;
  /** Moves past one whose sound will not play, with nothing recorded. */
  onSkip: () => void;
  onDone: (given: Given) => void;
}) {
  const chosen = (stage: Given["stage"]) => (correct: boolean, userAnswer = "") =>
    onDone({ stage, correct, originalCorrect: correct, userAnswer });
  const typed = (correct: boolean, userAnswer: string, originalCorrect: boolean) =>
    onDone({ stage: "typed", correct, originalCorrect, userAnswer });

  switch (exercise.kind) {
    case "matching":
      return <Matching exercise={exercise} onDone={chosen("mc")} />;
    case "pick":
      return <PickOne question={exercise} onSkip={onSkip} onDone={chosen("mc")} />;
    case "sentence":
      return tiles ? (
        <SentenceTiles exercise={exercise} onDone={chosen("tiles")} />
      ) : (
        <TypedAnswer
          label="Write the sentence in Korean"
          prompt={exercise.prompt}
          accepted={exercise.answer}
          sentence
          onDone={typed}
        />
      );
    default:
      return (
        <TypedAnswer
          label={exercise.payload?.speak ? "Listen and write" : "Fill in the blank"}
          prompt={asAsked(exercise.prompt)}
          accepted={exercise.answer}
          english={exercise.english}
          extras={{ payload: exercise.payload, chapterId }}
          onSkip={onSkip}
          onDone={typed}
        />
      );
  }
}
