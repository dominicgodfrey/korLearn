import { useEffect, useRef, useState } from "react";

import { normalize, spokenText } from "../answers";
import { isSecondClick } from "../step";
import { Icon } from "./Icon";
import { SpeakButton } from "./Module";
import { BigKorean, Dock, Stage, StepButton } from "./Page";
import { CROSS, TICK } from "./Verdict";

/** How long a right answer is seen before the next question. */
const BEAT_MS = 450;

/** What a word means, picked from a few: by touch, by mouse, or by number. */
export function Choices({
  korean,
  answer,
  options,
  onDone,
}: {
  korean: string;
  answer: string;
  options: string[];
  onDone: (correct: boolean, chosen: string) => void;
}) {
  const [chosen, setChosen] = useState<string | null>(null);
  const prompt = useRef<HTMLParagraphElement>(null);
  const timer = useRef<number | undefined>(undefined);

  // Focus starts on the question, so Tab goes straight to the first option
  // and a screen reader reads the word first.
  useEffect(() => prompt.current?.focus({ preventScroll: true }), []);
  // Leaving within the beat before auto-advance must record nothing.
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Options are told apart normalized ("Mr." is "Mr") but shown as written.
  const isAnswer = (option: string) => normalize(option) === normalize(answer);
  const right = chosen !== null && isAnswer(chosen);

  function choose(option: string) {
    if (chosen !== null) return;
    setChosen(option);
    // A right answer moves on after a beat. A wrong one waits for Continue,
    // so there is time to read which option was right.
    if (isAnswer(option)) timer.current = window.setTimeout(() => onDone(true, option), BEAT_MS);
  }

  useEffect(() => {
    const number = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      const option = options[Number(e.key) - 1];
      if (option !== undefined) choose(option);
    };
    document.addEventListener("keydown", number);
    return () => document.removeEventListener("keydown", number);
  });

  return (
    <>
      <Stage>
        <p ref={prompt} tabIndex={-1} className="w-full focus:outline-none">
          <BigKorean>{korean}</BigKorean>
        </p>
        {/* Its room is kept while it is not known whether there is a voice. */}
        <div className="h-11">
          <SpeakButton text={spokenText(korean)} />
        </div>
        <p role="status" className="flex min-h-11 items-center justify-center gap-1.5">
          {chosen === null ? (
            <span className="text-sm text-quiet">What does this mean?</span>
          ) : right ? (
            <span className="text-good">Correct</span>
          ) : (
            <span>Not quite. It means &ldquo;{answer}&rdquo;.</span>
          )}
        </p>
      </Stage>
      <Dock>
        <div className="w-full border-t border-line sm:w-[28rem]">
          {options.map((option, i) => {
            const correct = isAnswer(option);
            const marked = chosen !== null && (correct || option === chosen);
            return (
              <button
                key={option}
                type="button"
                // aria-disabled rather than disabled: a disabled button drops
                // focus to the page, and the keyboard loses its place.
                aria-disabled={chosen !== null || undefined}
                aria-keyshortcuts={String(i + 1)}
                // The question opens where the last one's button was, and a right answer
                // moves on by itself: a second click was not meant for it.
                onClick={(e) => !isSecondClick(e) && choose(option)}
                className={[
                  "flex min-h-14 w-full items-center gap-3 border-b border-line px-2 py-1.5 text-left text-lg leading-snug transition-colors",
                  chosen === null
                    ? "hover:bg-soft active:bg-soft"
                    : marked
                      ? `font-semibold ${correct ? "text-good" : "text-bad"}`
                      : "text-quiet",
                ].join(" ")}
              >
                <span aria-hidden="true" className="w-4 text-sm font-normal text-quiet pointer-coarse:hidden">
                  {i + 1}
                </span>
                <span className="grow">{option}</span>
                {marked && <Icon d={correct ? TICK : CROSS} />}
              </button>
            );
          })}
        </div>
        {/* Room for the button, so the options do not move when it comes. */}
        <div className="mt-2 flex min-h-14 w-full justify-center">
          {chosen !== null && !right && <StepButton onStep={() => onDone(false, chosen)}>Continue</StepButton>}
        </div>
      </Dock>
    </>
  );
}
