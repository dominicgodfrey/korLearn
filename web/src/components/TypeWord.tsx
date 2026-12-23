import { acceptedForms } from "../answers";
import type { VocabItem } from "../api";
import { useTaught } from "../taught";
import { TypedAnswer } from "./TypedAnswer";

/** A word to be written from its English. Learning it and reviewing it ask the same way. */
export function TypeWord({
  word,
  onDone,
}: {
  word: VocabItem;
  onDone: (correct: boolean, typed: string, graderSaid: boolean, fixed: boolean) => void;
}) {
  return (
    <TypedAnswer
      label="Type this in Korean"
      prompt={word.english.join(", ")}
      accepted={[...acceptedForms(word.korean), ...word.accept]}
      note={word.notes}
      words={useTaught().words}
      onDone={onDone}
    />
  );
}
