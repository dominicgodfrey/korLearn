import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { isCorrect } from "../answers";
import { langOf } from "../study";
import { isSecondClick } from "../step";
import { eyebrow, primaryButton, secondaryButton, StepButton, textField } from "./Page";

/**
 * One typed question: the prompt, a field, Check, and what happened. Learn,
 * Grammar and Practice all ask this way, so the parts that are easy to get
 * wrong — reading a Korean keyboard, what Enter does, overruling a verdict —
 * live here once.
 */
export function TypedAnswer({
  label,
  prompt,
  accepted,
  extras,
  verdict: describe,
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
  /** What to say once it is checked. */
  verdict: (correct: boolean) => ReactNode;
  placeholder: string;
  promptClass: string;
  inputClass: string;
  onDone: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const checkedAt = useRef(0);
  const labelId = useId();
  const promptId = useId();

  useEffect(() => input.current?.focus(), []);

  // Enter checks and Enter continues, so one press too many would answer the
  // next question before it has been read. A held key never counts, and Enter
  // in an empty field does nothing; Check still takes a blank on purpose, for
  // giving up on a word.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter") return;
    const blankField = e.target === input.current && input.current.value.trim() === "";
    if (e.repeat || blankField) e.preventDefault();
  }

  return (
    <form
      onKeyDown={onKeyDown}
      // The verdict moves the buttons down, so the second press of a
      // double-click lands beside them and would take focus off Continue.
      onMouseDown={(e) => {
        // Any later, and it is someone selecting a word to look up.
        if (e.detail > 1 && Date.now() - checkedAt.current < 500) e.preventDefault();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict !== null) {
          onDone(verdict, typed, verdict);
          return;
        }
        // Read the field itself: with a Korean IME the last syllable may still
        // be composing when Enter lands, and state can be one keystroke behind.
        const value = input.current?.value ?? typed;
        setTyped(value);
        setVerdict(isCorrect(value, accepted));
        checkedAt.current = Date.now();
      }}
    >
      <p id={labelId} className={eyebrow}>
        {label}
      </p>
      <p id={promptId} lang={langOf(prompt)} className={promptClass}>
        {prompt}
      </p>
      {extras}

      <input
        ref={input}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        readOnly={verdict !== null}
        aria-labelledby={`${labelId} ${promptId}`}
        lang="ko"
        autoComplete="off"
        autoCapitalize="off"
        spellCheck={false}
        className={`${textField} ${inputClass}`}
        placeholder={placeholder}
      />

      <div role="status" className="mt-4">
        {verdict !== null && (
          <p className={verdict ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
            {describe(verdict)}
          </p>
        )}
      </div>

      {verdict === null ? (
        <button
          type="submit"
          onClick={(e) => {
            if (isSecondClick(e)) e.preventDefault();
          }}
          className={`${primaryButton} mt-4`}
        >
          Check
        </button>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <StepButton>Continue</StepButton>
          {!verdict && (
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
    </form>
  );
}
