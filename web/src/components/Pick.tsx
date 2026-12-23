import { useEffect, useRef, useState, type RefObject } from "react";

import { spokenText } from "../answers";
import type { Exercise } from "../api";
import { mayAutoplay, speak, stopAudio } from "../audio";
import { isSecondClick } from "../step";
import { langOf } from "../study";
import { Icon, PLAY } from "./Icon";
import { useSpeech } from "../speech";
import { Dock, Mixed, quietButton, Stage, StepButton } from "./Page";

/**
 * Whether an exercise plays a sound and asks which one it was. Those belong to
 * the listen module and no other. The server draws the same line when it counts
 * them; see Exercise.ByEar in Go.
 */
export const byEar = (e: Exercise) => e.kind === "pick" && Boolean(e.payload?.speak);

/** A right answer stays up this long before the next question. */
const BEAT_MS = 500;

/**
 * A question answered by picking one of two to four choices, after a prompt or
 * a sound. A right pick moves on by itself. After a wrong one every choice with
 * a sound becomes its own play button, so the two that were confused can be
 * heard next to each other for as long as it takes.
 */
export function Pick({
  question,
  onDone,
  onSkip,
}: {
  question: Omit<Exercise, "id" | "kind" | "grammarPointSlug" | "english">;
  onDone: (correct: boolean, picked: string) => void;
  /** Offered when the sound will not play, which leaves nothing to go on. */
  onSkip?: () => void;
}) {
  const answer = question.answer[0] ?? "";
  const choices = question.payload?.choices ?? [];
  const sound = question.payload?.speak;

  const [picked, setPicked] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const speech = useSpeech();
  const start = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const right = picked === answer;

  function play(text: string) {
    setFailed(false);
    void speak(text, { sidecar: speech.sidecar }).then((ok) => setFailed(!ok));
  }

  // Focus starts on the sound, or on the prompt when there is none, and the
  // sound plays as the question opens.
  useEffect(() => {
    start.current?.focus({ preventScroll: true });
    if (sound && mayAutoplay()) play(sound);
    // Leaving within the beat before the next question must record nothing.
    return () => {
      window.clearTimeout(timer.current);
      stopAudio();
    };
    // Once, as the question opens: it is keyed by its exercise.
  }, []);

  function press(choice: string) {
    if (picked !== null) {
      const own = spokenText(choice);
      if (!right && own && speech.available) play(own);
      return;
    }
    setPicked(choice);
    if (choice === answer) timer.current = window.setTimeout(() => onDone(true, choice), BEAT_MS);
  }

  // The number on a choice picks it, and afterwards plays it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const choice = choices[Number(e.key) - 1];
      if (choice !== undefined) press(choice);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // Every render, so the keys always answer the question on screen.
  });

  const longest = Math.max(...choices.map((c) => c.length));
  const canHear = choices.some((c) => spokenText(c)) && speech.available;

  return (
    <>
      <Stage
        cue={
          <h2
            ref={sound ? undefined : (start as RefObject<HTMLHeadingElement>)}
            tabIndex={-1}
            className="text-balance focus:outline-none"
          >
            {/* When the choices are the sounds themselves the prompt would only
                say them over again. It still names the question in lists. */}
            {sound && choices.includes(sound) ? "Which one do you hear?" : <Mixed>{question.prompt}</Mixed>}
          </h2>
        }
      >
        {sound && (
          <button
            ref={start as RefObject<HTMLButtonElement>}
            type="button"
            aria-label="Play the sound"
            onKeyDown={(e) => e.repeat && e.preventDefault()}
            onClick={() => play(sound)}
            className="mt-3 flex h-20 w-20 items-center justify-center rounded-full border border-edge transition-colors hover:border-ink active:bg-soft"
          >
            <Icon d={PLAY} size={30} className="translate-x-0.5" />
          </button>
        )}
        {/* Its room is kept, so nothing moves when there is something to say. */}
        <div role="status" className="mt-5 min-h-14">
          {picked === null ? (
            failed && <p className="text-quiet">That sound didn&rsquo;t play. Try it again.</p>
          ) : right ? (
            <p className="text-lg text-good">Correct</p>
          ) : (
            <>
              <p className="text-lg">
                <Mixed>{`It was ${answer}. You picked ${picked}.`}</Mixed>
              </p>
              {canHear && <p className="text-quiet">Tap each one to hear the difference.</p>}
            </>
          )}
        </div>
      </Stage>

      <Dock>
        <div
          role="group"
          aria-label="Choices"
          className={`grid w-full gap-2 ${COLUMNS[longest > 3 ? 1 : choices.length === 4 && longest > 1 ? 2 : choices.length]}`}
        >
          {choices.map((choice, i) => {
            const state =
              picked === null ? "open" : choice === answer ? "right" : choice === picked ? "wrong" : "other";
            const playable = picked !== null && !right && speech.available && spokenText(choice) !== "";
            return (
              <button
                key={choice}
                type="button"
                // aria-disabled, not disabled: focus stays where it was.
                aria-disabled={(picked !== null && !playable) || undefined}
                onClick={(e) => !isSecondClick(e) && press(choice)}
                className={`relative flex min-h-28 min-w-0 items-center justify-center rounded-[10px] border px-2 py-7 transition-colors ${LOOK[state]}`}
              >
                <span
                  lang={langOf(choice)}
                  className={`font-medium ${longest === 1 ? "text-5xl" : longest <= 3 ? "text-3xl" : "text-lg"}`}
                >
                  {choice}
                </span>
                <span className="absolute inset-x-0 bottom-1.5 flex h-5 items-center justify-center gap-1 text-sm text-quiet">
                  {state === "open" && (
                    <kbd aria-hidden="true" className="hidden font-sans pointer-fine:inline">
                      {i + 1}
                    </kbd>
                  )}
                  {state === "right" && <Icon d="m5 12.5 4.5 4.5L19 7.5" className="text-good" />}
                  {state === "wrong" && <Icon d="m6 6 12 12M18 6 6 18" className="text-bad" />}
                  {playable && <Icon d={PLAY} size={16} className="text-ink" />}
                  <span className="sr-only">
                    {state === "right" ? "right answer" : state === "wrong" ? "your pick" : ""}
                    {playable && ", play it"}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="flex min-h-14 w-full justify-center">
          {picked !== null && !right && (
            <StepButton onStep={() => onDone(false, picked)}>Continue</StepButton>
          )}
          {picked === null && failed && onSkip && (
            <button type="button" onClick={onSkip} className={quietButton}>
              Skip this one
            </button>
          )}
        </div>
      </Dock>
    </>
  );
}

/** Written out, because Tailwind reads class names from the source. */
const COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
};

const LOOK = {
  open: "border-edge hover:border-ink active:bg-soft",
  right: "border-good bg-good-soft",
  wrong: "border-bad bg-bad-soft",
  other: "border-line text-quiet",
};
