import { useId } from "react";

import { spokenText } from "../answers";
import type { VocabItem } from "../api";
import { useSaysItself } from "../speech";
import { SpeakButton } from "./Module";
import { BigKorean, Dock, Mixed, Stage, StepButton } from "./Page";

/**
 * A new word, shown before anything is asked about it: how it looks, how it
 * sounds and what it means. Nothing is recorded, since nothing was answered.
 */
export function Meet({
  word,
  number,
  of,
  onNext,
}: {
  word: VocabItem;
  /** Which one it is of the new words in this set. */
  number: number;
  of: number;
  onNext: () => void;
}) {
  const spoken = spokenText(word.korean);
  useSaysItself(spoken);
  const id = useId();
  return (
    <>
      <Stage
        cue={
          <p className="text-base font-normal text-quiet">
            New word {number} of {of}
          </p>
        }
      >
        <div id={id} className="w-full">
          <BigKorean>{word.korean}</BigKorean>
          {/* Its room is kept while it is not known whether there is a voice. */}
          <div className="h-11">
            <SpeakButton text={spoken} />
          </div>
          <p className="text-phrase">{word.english.join(", ")}</p>
          {word.notes && (
            <p className="mx-auto mt-4 max-w-[26rem] text-balance text-quiet">
              <Mixed>{word.notes}</Mixed>
            </p>
          )}
        </div>
      </Stage>
      <Dock>
        <StepButton top onStep={onNext} describedBy={id}>
          Next
        </StepButton>
      </Dock>
    </>
  );
}
