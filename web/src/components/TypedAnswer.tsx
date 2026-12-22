import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { isBlank, isCorrect, spokenText, wantsHangul } from "../answers";
import { DONT_KNOW } from "../api";
import { speak } from "../audio";
import { explainMistake } from "../mistakes";
import { langOf } from "../study";
import { isSecondClick } from "../step";
import { DontKnowButton, KoreanField, type Field } from "./KoreanField";
import { useSpeech } from "./Module";
import { NearMiss } from "./NearMiss";
import { eyebrow, primaryButton, secondaryButton, StepButton } from "./Page";

/** What came of a typed answer. "unknown" is a miss nobody guessed at. */
export type Outcome = "right" | "wrong" | "unknown";

/** How a missed answer is introduced: only a guess can be "not quite". */
export function missLead(outcome: Outcome): string {
  return outcome === "unknown" ? "The answer is " : "Not quite. The answer is ";
}

/**
 * One typed question: the prompt, a field, Check, and what happened. Learn,
 * Grammar and Practice all ask this way, so the parts that are easy to get
 * wrong — what Enter does, giving up, explaining a near miss, overruling a
 * verdict — live here once.
 */
export function TypedAnswer({
  label,
  prompt,
  accepted,
  extras,
  verdict,
  placeholder,
  promptClass,
  inputClass,
  onDone,
}: {
  label: string;
  prompt: string;
  accepted: string[];
  /** A sound or a figure the question is answered from. */
  extras?: ReactNode;
  /** What to say once it is checked, or given up on. */
  verdict: (outcome: Outcome) => ReactNode;
  placeholder: string;
  promptClass: string;
  inputClass: string;
  onDone: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // Check was pressed with nothing to check.
  const [nudged, setNudged] = useState(false);
  const input = useRef<Field>(null);
  const speech = useSpeech();
  const labelId = useId();
  const promptId = useId();

  useEffect(() => input.current?.focus(), []);

  // Enter checks and Enter continues, so one press too many would answer the
  // next question before it has been read. A held key never counts, and Enter
  // in an empty field does nothing.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter") return;
    const blankField = e.target === input.current && isBlank(input.current.value);
    if (e.repeat || blankField) e.preventDefault();
  }

  function submit() {
    if (outcome === "unknown") onDone(false, DONT_KNOW, false);
    else if (outcome) onDone(outcome === "right", typed, outcome === "right");
    else {
      // Read the field itself: with a Korean IME the last syllable may still
      // be composing when Enter lands, and state can be one keystroke behind.
      const value = input.current?.value ?? typed;
      if (isBlank(value)) {
        // Not a wrong answer: pressed too soon, or meant for the button that
        // gives up. Say which button that is and leave the question open.
        setNudged(true);
        input.current?.focus();
        return;
      }
      setTyped(value);
      setOutcome(isCorrect(value, accepted) ? "right" : "wrong");
    }
  }

  function giveUp() {
    setOutcome("unknown");
    const sound = spokenText(accepted[0] ?? "");
    if (sound && speech.available) void speak(sound, { sidecar: speech.sidecar });
  }

  const mistake = outcome === "wrong" ? explainMistake(typed, accepted) : null;

  return (
    <form
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <p id={labelId} className={eyebrow}>
        {label}
      </p>
      <p id={promptId} lang={langOf(prompt)} className={promptClass}>
        {prompt}
      </p>
      {extras}

      <KoreanField
        ref={input}
        value={typed}
        onChange={(value) => {
          setTyped(value);
          setNudged(false);
        }}
        korean={wantsHangul(accepted)}
        readOnly={outcome !== null}
        labelledBy={`${labelId} ${promptId}`}
        placeholder={placeholder}
        className={inputClass}
      >
        <div role="status" className="mt-4">
          {outcome !== null && (
            <div className={OUTCOME_COLOR[outcome]}>
              {verdict(outcome)}
              {mistake && <NearMiss mistake={mistake} />}
            </div>
          )}
          {nudged && outcome === null && (
            <p className="text-sm text-stone-600 dark:text-stone-300">
              Type an answer first, or choose &ldquo;I don&rsquo;t know&rdquo;.
            </p>
          )}
        </div>

        {outcome === null ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="submit"
              onClick={(e) => {
                if (isSecondClick(e)) e.preventDefault();
              }}
              className={primaryButton}
            >
              Check
            </button>
            <DontKnowButton onGiveUp={giveUp} />
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap gap-2">
            <StepButton>Continue</StepButton>
            {outcome === "wrong" && (
              // Deterministic matching cannot know that a different spacing or
              // an equally valid form was right. The override is recorded as
              // an override, so how often it is used stays visible.
              <button
                type="button"
                onClick={() => onDone(true, typed, false)}
                className={secondaryButton}
              >
                I was right
              </button>
            )}
          </div>
        )}
      </KoreanField>
    </form>
  );
}

const OUTCOME_COLOR: Record<Outcome, string> = {
  right: "text-green-700 dark:text-green-400",
  wrong: "text-red-700 dark:text-red-400",
  unknown: "text-stone-600 dark:text-stone-300",
};
