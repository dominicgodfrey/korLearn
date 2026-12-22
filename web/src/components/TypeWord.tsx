import { acceptedForms } from "../answers";
import type { VocabItem } from "../api";
import { TypedAnswer } from "./TypedAnswer";

/** A word to be written from its English. Learning it and reviewing it ask the same way. */
export function TypeWord({
  word,
  words,
  onDone,
}: {
  word: VocabItem;
  /** What has been taught. See slipOf. */
  words?: readonly string[];
  onDone: (correct: boolean, typed: string, graderSaid: boolean, fixed: boolean) => void;
}) {
  return (
    <TypedAnswer
      label="Type this in Korean"
      prompt={word.english.join(", ")}
      accepted={[...acceptedForms(word.korean), ...word.accept]}
      note={word.notes}
      words={words}
      onDone={onDone}
    />
  );
}
