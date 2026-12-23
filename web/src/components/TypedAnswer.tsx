import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { isBlank, isCorrect, normalize, spokenAnswer, wantsHangul } from "../answers";
import { DONT_KNOW } from "../api";
import { speak, stopAudio } from "../audio";
import { strokes, withoutShift } from "../hangul";
import { hasTyped, haveTyped } from "../koreanKeys";
import {
  doubledIn,
  heldAgainst,
  howToShift,
  matchSentence,
  plainSentence,
  slipOf,
  type Outcome,
  type Slip,
  type TaughtWord,
} from "../mistakes";
import { fillIn } from "../sentence";
import { isSecondClick } from "../step";
import { DontKnowButton, useKoreanField, type Field } from "./KoreanField";
import { useSpeech } from "../speech";
import { Dock, mainButton, Mixed, quietButton, Stage, StepButton } from "./Page";
import { PromptExtras, type Extras } from "./PromptExtras";
import { fit, FilledIn, isLong, isPass, Verdict, VerdictWords, type Shown } from "./Verdict";

/**
 * One typed question: what is asked, a line to write on, Check, and what
 * happened. Learn, Grammar and Practice all ask this way, so the parts that are
 * easy to get wrong — what Enter does, giving up, explaining a near miss,
 * overruling a verdict — live here once.
 *
 * A slip (see slipOf) is not called wrong at once. What kind of thing is off is
 * said, without the answer, and there is one more go. It is recorded once, as
 * the miss it began as, with what was typed first: a score is the share of
 * first tries that were right, and the first try was not. `fixed` tells the
 * caller, which asks for the word once more: it has not been typed right by
 * itself yet.
 *
 * Once it is answered a blank fills in where it stands, and if that makes a
 * Korean sentence, the whole of it is what is said and translated. After any
 * miss the answer is played without being asked for.
 *
 * A whole sentence is judged by its words. How it is punctuated is not looked at,
 * a slip in its spacing is right with a word about it, and of all that is accepted
 * only the one nearest to what was written is shown. It is played either way.
 */
export function TypedAnswer({
  label,
  prompt,
  accepted,
  sentence = false,
  english,
  extras,
  note,
  words,
  onSkip,
  onDone,
}: {
  /** What to do, in a few words: "Type this in Korean". */
  label: string;
  prompt: string;
  accepted: string[];
  /** The answer is a whole sentence, written from its English. */
  sentence?: boolean;
  /** What the prompt means once its blank is filled. */
  english?: string;
  /** A sound or a figure the question is answered from. */
  extras?: Extras;
  /** Something worth knowing about the answer, shown once it is checked. */
  note?: string;
  /** What has been taught, when the answer is itself a word. See explainMistake. */
  words?: readonly TaughtWord[];
  /** Offered in place of giving up when the sound will not play: nothing was missed. */
  onSkip?: () => void;
  onDone: (correct: boolean, typed: string, graderSaid: boolean, fixed: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // The first go, once it turned out to be a slip.
  const [first, setFirst] = useState<{ typed: string; slip: Slip } | null>(null);
  const [hint] = useState(() => (wantsHangul(accepted) ? typingHint(accepted) : null));
  // Check was pressed with nothing to check.
  const [nudged, setNudged] = useState(false);
  const [silent, setSilent] = useState(false);
  const input = useRef<Field>(null);
  const written = useRef<HTMLDivElement>(null);
  const speech = useSpeech();
  const labelId = useId();
  const promptId = useId();
  const long = sentence || isLong(accepted[0] ?? "");

  const { field, keys, keysSwitch, touch } = useKoreanField({
    ref: input,
    value: typed,
    onChange: (value) => {
      setTyped(value);
      setNudged(false);
    },
    korean: wantsHangul(accepted),
    long,
    digits: /\d/.test(accepted.join("")),
    labelledBy: `${labelId} ${promptId}`,
    className: long
      ? "written-long block min-h-[3lh] resize-none field-sizing-content pt-2 text-center"
      : "written-row written-text text-center",
  });

  useEffect(() => {
    input.current?.focus();
    // The answer, played after a miss, is not for the next question.
    return stopAudio;
  }, []);

  // On a small phone a long answer and its correction do not fit above the
  // Dock at once, and the correction is what to see.
  useEffect(() => {
    const el = written.current;
    const dock = el?.closest("form")?.querySelector<HTMLElement>("[data-dock]");
    if (!outcome || !touch || !el || !dock) return;
    el.style.scrollMarginBottom = `${dock.offsetHeight}px`;
    el.scrollIntoView({ block: "nearest" });
  }, [outcome, touch]);

  // Enter checks and Enter continues, so one press too many would answer the
  // next question before it has been read. A held key never counts, and Enter
  // in an empty field does nothing.
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter") return;
    const blankField = e.target === input.current && isBlank(input.current.value);
    if (e.repeat || blankField) e.preventDefault();
  }

  function close(outcome: Outcome, value = typed) {
    setOutcome(outcome);
    if (!speech.available || (!sentence && (outcome === "right" || outcome === "fixed"))) return;
    const sound = sentence
      ? heldAgainst(outcome, value, accepted).accepted[0]
      : fillIn(prompt, accepted[0] ?? "")?.korean || spokenAnswer(accepted);
    if (sound) void speak(sound, { sidecar: speech.sidecar });
  }

  function submit() {
    if (outcome) {
      const given = first?.typed ?? (outcome === "unknown" ? DONT_KNOW : typed);
      onDone(isPass(outcome), given, isPass(outcome), outcome === "fixed");
      return;
    }
    // Read the field itself: with a Korean IME the last syllable may still
    // be composing when Enter lands, and state can be one keystroke behind.
    const value = input.current?.value ?? typed;
    setTyped(value);
    const match = sentence ? matchSentence(value, accepted) : isCorrect(value, accepted) ? "right" : null;
    const slip =
      first || match
        ? null
        : sentence
          ? slipOf(plainSentence(value), accepted.map(plainSentence))
          : slipOf(value, accepted, words);
    if (isBlank(value)) {
      // Not a wrong answer: pressed too soon, or meant for the button that
      // gives up. Say which button that is and leave the question open.
      setNudged(true);
    } else if (match) {
      if (hint) haveTyped("Korean");
      if (needsShift(value)) haveTyped("Shift");
      close(first ? "fixed" : match, value);
      return;
    } else if (slip) {
      setFirst({ typed: value, slip });
    } else if (!first || normalize(value) !== normalize(first.typed)) {
      close("wrong", value);
      return;
    }
    // Still open, and so is a second go that has changed nothing yet.
    input.current?.focus();
  }

  const help = nudged ? (
    <>Type an answer first, or choose &ldquo;I don&rsquo;t know&rdquo;.</>
  ) : (
    first && (
      <Mixed>
        {`Nearly. ${first.slip === "doubled" ? howToShift(doubledIn(first.typed, accepted)!) : SLIPS[first.slip]}`}
      </Mixed>
    )
  );
  const shown: Shown | null = outcome && {
    outcome,
    ...(sentence ? heldAgainst(outcome, typed, accepted) : { typed, accepted }),
    words,
    prompt,
    english,
  };
  // Under the button there is always room on a computer, and on a phone where
  // the keys were. Without them it would push the button up.
  const noteBelow = !touch || Boolean(keys);

  return (
    <form
      onKeyDown={onKeyDown}
      // The second press of a double-click on Check meets Continue, which has
      // focus by then. Not every browser would leave it there.
      onMouseDown={(e) => {
        if (e.detail > 1 && e.target !== input.current) e.preventDefault();
      }}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      // With a sound or a figure to answer from there is more to fit, so the
      // question starts higher.
      className="flex grow flex-col sm:grow-0 [&:has([data-extras]:not(:empty))>:first-child]:pt-4"
    >
      <Stage
        high={touch}
        cue={
          <p id={promptId} className={promptSize(prompt)}>
            <FilledIn prompt={prompt} accepted={accepted} shown={shown} />
          </p>
        }
      >
        {extras && (
          <div data-extras className="mb-3 flex w-full flex-col items-center empty:hidden">
            <PromptExtras {...extras} onSound={(heard) => setSilent(!heard)} />
          </div>
        )}
        <div ref={written} className="written">
          {/* Heard as it changes. What is on screen says the same, set out to
              be looked at. */}
          <p role="status" className="sr-only">
            {shown ? <VerdictWords {...shown} /> : help}
          </p>
          <p id={labelId} hidden>
            {label}
          </p>
          {shown ? (
            <>
              <Verdict {...shown} />
              {!noteBelow && note && <p className="text-sm text-quiet">{note}</p>}
            </>
          ) : (
            <div style={fit(accepted[0] ?? "", typed)}>
              {field}
              <p aria-hidden="true" className={`min-h-9 pt-2 ${help ? "font-medium" : "text-sm text-quiet"}`}>
                {help || <Mixed>{label}</Mixed>}
              </p>
              {hint && keys && (
                <p className={`-mt-2 pb-2 text-sm ${help ? "invisible" : ""}`}>
                  <Mixed>{hint}</Mixed>
                </p>
              )}
              {!touch && keys}
            </div>
          )}
        </div>
      </Stage>

      <Dock>
        {shown ? (
          <StepButton>Continue</StepButton>
        ) : (
          <button
            type="submit"
            onClick={(e) => {
              if (isSecondClick(e)) e.preventDefault();
            }}
            className={mainButton}
          >
            Check
          </button>
        )}
        <div className="flex min-h-11 flex-wrap justify-center gap-x-8">
          {!shown && (
            <>
              {silent && onSkip ? (
                <button type="button" onClick={(e) => !isSecondClick(e) && onSkip()} className={quietButton}>
                  Skip this one
                </button>
              ) : (
                <DontKnowButton onGiveUp={() => close("unknown")} />
              )}
              {keysSwitch}
            </>
          )}
          {outcome === "wrong" && (
            // Deterministic matching cannot know that a different spacing or
            // an equally valid form was right. The override is recorded as
            // an override, so how often it is used stays visible.
            <button
              type="button"
              onClick={() => onDone(true, typed, false, false)}
              className={quietButton}
            >
              I was right
            </button>
          )}
        </div>
        <BelowTheButton keys={touch && keys} gone={shown !== null}>
          {noteBelow && note}
        </BelowTheButton>
      </Dock>
    </form>
  );
}

/**
 * A phone's keys, under the button at the thumbs. Once the answer is checked
 * their room is kept, and used for the note: closing it up would drop the
 * button that goes on from where Check was a moment ago.
 */
function BelowTheButton({
  keys,
  gone,
  children,
}: {
  keys: ReactNode;
  gone: boolean;
  children: ReactNode;
}) {
  if (!keys && !(gone && children)) return null;
  return (
    <div className="relative -mx-[18px] w-[calc(100%+36px)] sm:mx-0 sm:w-full">
      {keys && (
        <div inert={gone} className={gone ? "invisible" : ""}>
          {keys}
        </div>
      )}
      {gone && children && (
        <p className={`px-[18px] text-center text-sm text-quiet ${keys ? "absolute inset-x-0 top-0" : ""}`}>
          {children}
        </p>
      )}
    </div>
  );
}

/** What is off, never where: the second go is still theirs. */
const SLIPS: Record<Exclude<Slip, "doubled">, string> = {
  missing: "One letter is missing.",
  extra: "There is one letter too many.",
  moved: "One letter is in the wrong syllable.",
  spacing: "Check the spacing.",
};

const needsShift = (text: string) => strokes(text).some(withoutShift);

/**
 * What there is to know about the keys and has not been done yet: a letter that
 * takes Shift, where the answer has one, and before that how a block is typed.
 * Said by an example that is not in the answer, until one is typed right.
 */
function typingHint(accepted: string[]): string | null {
  if (needsShift(accepted[0] ?? "") && !hasTyped("Shift")) {
    return howToShift(strokes(accepted.join("")).includes("ㄲ") ? "ㅆ" : "ㄲ");
  }
  if (hasTyped("Korean")) return null;
  const block = ["이", "우", "어"].find((b) => !accepted.some((a) => a.includes(b))) ?? "으";
  const [first, second] = strokes(block);
  return `Type ${first}, then ${second}, to make ${block}.`;
}

/** A prompt is anything from one word to an instruction. */
function promptSize(prompt: string): string {
  if (prompt.length <= 34) return "";
  return prompt.length <= 90 ? "text-xl leading-snug text-balance" : "text-lg leading-snug";
}
