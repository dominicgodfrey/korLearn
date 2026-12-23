import type { CSSProperties, ReactNode } from "react";

import { acceptedForms, isCorrect, normalize, spokenAnswer, spokenText, wantsHangul } from "../answers";
import { explainMistake, type Outcome, type Piece, type TaughtWord } from "../mistakes";
import { fillIn, particleReason, type Filled } from "../sentence";
import { langOf } from "../study";
import { Icon } from "./Icon";
import { SpeakButton } from "./Module";
import { Mixed } from "./Page";

/** How a missed answer is introduced: only a guess can be "not quite". */
export function missLead(outcome: Outcome): string {
  return outcome === "unknown" ? "The answer is " : "Not quite. The answer is ";
}

/** About how wide a text is, in syllables. */
function spread(text: string): number {
  return [...text].reduce((n, c) => n + (c === " " ? 0.35 : /[ㄱ-ㅣ가-힣]/.test(c) ? 1 : 0.6), 0);
}

/** Longer than this is a sentence: a size to read at, on as many lines as it takes. */
const ONE_LINE = 8;
export const isLong = (...texts: string[]) => texts.some((t) => spread(t) > ONE_LINE);

/** For the `fit` class: how much has to go on the line. Two at least, so a short answer is not a giant. */
export const fit = (...texts: string[]) =>
  ({ "--n": Math.max(2, ...texts.map(spread)).toFixed(2) }) as CSSProperties;

/**
 * The answer as a lesson writes it. `accepted` may also hold what the shorthand
 * of an entry stands for, which is there to be compared with, not to be shown.
 */
export function shownAnswer(accepted: string[]): string {
  const [first = "", ...rest] = accepted;
  const same = new Set(acceptedForms(first));
  return [first, ...rest.filter((a) => !same.has(a))].join(" / ");
}

export interface Shown {
  outcome: Outcome;
  typed: string;
  accepted: string[];
  /** It is a whole sentence, set as one however short it is. */
  sentence?: boolean;
  /** What has been taught, when the answer is itself a word. See explainMistake. */
  words?: readonly TaughtWord[];
  /** What was asked, where it may be a sentence with a blank in it. */
  prompt?: string;
  /** What that sentence means. */
  english?: string;
}

/** Whether it counts as right. A slip put right was a miss first. */
export const isPass = (outcome: Outcome) => outcome === "right" || outcome === "spaced";

/** Whether it was right in the end, and is shown so. */
const endedRight = (outcome: Outcome) => isPass(outcome) || outcome === "fixed";

/** The prompt with its blank filled: with what was written, if that was right. */
function filledIn({ outcome, typed, accepted, prompt }: Shown): Filled | null {
  const written = endedRight(outcome) && accepted.find((a) => isCorrect(typed, [a]));
  return fillIn(prompt ?? "", written || (accepted[0] ?? ""));
}

function read({ outcome, typed, accepted, words }: Shown) {
  const answer = shownAnswer(accepted);
  // Letter by letter is for spelling Korean, not for how an English gloss is put.
  const mistake =
    (outcome === "wrong" || outcome === "spaced") && wantsHangul(accepted) ? explainMistake(typed, accepted, words) : null;
  const passed = endedRight(outcome);
  return { answer, mistake, passed, alsoShown: !passed || normalize(typed) !== normalize(answer) };
}

/**
 * How an answer went, in the place it was given: what was written stays where
 * it was written, the answer goes under it, and only what differs is marked. By
 * a line as well as a color, so it reads without one.
 *
 * It belongs in a `written` box, whose sizes the field and the tiles share, so
 * that nothing moves when this takes over from them.
 *
 * An answer that went into a sentence is shown there and not again: see FilledIn.
 */
export function Verdict(shown: Shown) {
  const { outcome, typed, accepted } = shown;
  const sentence = filledIn(shown)?.korean;
  if (sentence) return <SentenceVerdict shown={shown} sentence={sentence} />;
  const { answer, mistake, passed, alsoShown } = read(shown);
  const lined = mistake?.lined;
  const long = shown.sentence || isLong(typed, answer);
  const Row = long ? LongRow : ShortRow;
  const sound = lined ? spokenText(lined.answer.map((p) => p.text).join("")) : spokenAnswer(accepted);
  const play = sound ? <SpeakButton text={sound} label="Play the answer" /> : null;
  const reason = mistake?.reasons.join("; ") || "Not quite";

  return (
    <div style={fit(typed, answer, ...(lined ? [lined.typed.map((p) => p.text || "가").join("")] : []))}>
      {outcome !== "unknown" && (
        <Row name={outcome === "wrong" ? "You wrote" : ""} lang={langOf(typed)} play={alsoShown ? null : play}>
          {lined && !passed ? <Marked pieces={lined.typed} beside={lined.answer} mark={WRONG} /> : typed}
        </Row>
      )}
      {alsoShown && (
        <Row name="Answer" lang={langOf(answer)} play={play}>
          {lined ? <Marked pieces={lined.answer} beside={lined.typed} mark={RIGHT} /> : answer}
        </Row>
      )}
      <p aria-hidden="true" className="flex min-h-8 items-center justify-center gap-1.5 text-lg sm:min-h-12">
        {passed ? (
          <Passed outcome={outcome} />
        ) : (
          outcome === "wrong" && (
            <span className="text-balance leading-snug first-letter:uppercase">
              <Mixed>{reason}</Mixed>
            </span>
          )
        )}
      </p>
    </div>
  );
}

function Passed({ outcome }: { outcome: Outcome }) {
  return (
    <span className="flex items-center gap-1.5 text-good">
      <Icon d={TICK} />
      {PASSED[outcome]}
    </span>
  );
}

/**
 * The prompt, and once it is answered the same with its blank filled and
 * marked. The room that takes is kept from the start, so a line more of it
 * moves nothing.
 */
export function FilledIn({ prompt, accepted, shown }: { prompt: string; accepted: string[]; shown: Shown | null }) {
  const whole = fillIn(prompt, accepted[0] ?? "");
  if (!whole) return <Mixed>{prompt}</Mixed>;
  const now = shown && filledIn(shown);
  return (
    <span className="grid *:col-start-1 *:row-start-1">
      <span aria-hidden="true" className="invisible">
        <InPlace {...whole} />
      </span>
      <span>{now ? <InPlace {...now} /> : <Mixed>{prompt}</Mixed>}</span>
    </span>
  );
}

function InPlace({ before, filled, after }: Filled) {
  return (
    <>
      <Mixed>{before}</Mixed>
      <span lang={langOf(filled)} className={`underline ${LINE} ${RIGHT.text}`}>
        {filled}
      </span>
      <Mixed>{after}</Mixed>
    </>
  );
}

/** What is worth saying about a miss in a sentence, in one line, or nothing. */
function whyMissed({ outcome, typed, accepted, prompt = "" }: Shown, mistake: ReturnType<typeof explainMistake>): string {
  const others = accepted.slice(1);
  const wrote = outcome === "unknown" ? "" : typed;
  return (
    particleReason(prompt, accepted, wrote) ??
    (mistake?.reasons.join("; ") ||
      (others.length > 0 ? `${others[0]} is right too.` : ""))
  );
}

/**
 * Under a sentence that has just been filled in: what it means and how it
 * sounds, then how the answer went. A miss is given its reason here, since the
 * next sentence will need it.
 */
function SentenceVerdict({ shown, sentence }: { shown: Shown; sentence: string }) {
  const { outcome, typed, english } = shown;
  const { mistake, passed } = read(shown);
  const reason = passed ? "" : whyMissed(shown, mistake);
  return (
    <div className="text-lg leading-snug">
      {/* The button is taller than the line it starts, and must not part it
          from the next. */}
      <p className="text-balance pb-2 pt-1">
        <span className="-my-3 inline-block align-middle">
          <SpeakButton text={sentence} label="Play the sentence" />
        </span>
        <span aria-hidden="true">{english}</span>
      </p>
      <div aria-hidden="true" className="flex min-h-8 flex-col items-center gap-1">
        {passed && <Passed outcome={outcome} />}
        {outcome === "wrong" && (
          <p>
            <span className="text-quiet">You wrote </span>
            <span lang={langOf(typed)} className="font-medium">
              {mistake?.lined ? (
                <Marked pieces={mistake.lined.typed} beside={mistake.lined.answer} mark={WRONG} />
              ) : (
                <span className={`underline ${LINE} ${WRONG.text}`}>{typed}</span>
              )}
            </span>
          </p>
        )}
        {reason && (
          <p className="text-balance first-letter:uppercase">
            <Mixed>{reason}</Mixed>
          </p>
        )}
      </div>
    </div>
  );
}

/** The same in words, for the status line a screen reader hears. */
export function VerdictWords(shown: Shown) {
  const { outcome, typed } = shown;
  const { answer, mistake, passed, alsoShown } = read(shown);
  const sentence = filledIn(shown)?.korean;
  const reason = passed ? "" : sentence ? whyMissed(shown, mistake) : mistake?.reasons.join("; ");
  return (
    <>
      {passed ? `${PASSED[outcome]}. ` : missLead(outcome)}
      {alsoShown && <span lang={langOf(answer)}>{answer}</span>}
      {outcome === "wrong" && (
        <>
          . You wrote <span lang={langOf(typed)}>{typed}</span>
        </>
      )}
      {reason && (
        <>
          . <Mixed>{reason.replace(/\.$/, "")}</Mixed>
        </>
      )}
      {sentence && (
        <>
          . <span lang="ko">{sentence}</span> {shown.english}
        </>
      )}
    </>
  );
}

const PASSED: Partial<Record<Outcome, string>> = {
  right: "Correct",
  spaced: "Correct, but look at the spacing",
  fixed: "Right on the second try",
};

export const TICK = "m5 12.5 4.5 4.5L19 7.5";
export const CROSS = "m7 7 10 10M17 7 7 17";

interface RowProps {
  name: string;
  lang: "ko" | undefined;
  play: ReactNode;
  children: ReactNode;
}

/** The word in the middle of the screen, with room either side for the rest. */
function ShortRow({ name, lang, play, children }: RowProps) {
  return (
    <div className="written-row grid grid-cols-[4rem_1fr_4rem] items-center">
      <span aria-hidden="true" className="whitespace-nowrap text-left text-sm text-quiet">
        {name}
      </span>
      <span aria-hidden="true" lang={lang} className="written-text">
        {children}
      </span>
      <span className="flex justify-end">{play}</span>
    </div>
  );
}

/** What was written stands where it was written, so only the answer is named. */
function LongRow({ name, lang, play, children }: RowProps) {
  return (
    <div className="mb-3 first:pt-2">
      {(play || name === "Answer") && (
        <div className="flex min-h-11 items-center justify-center gap-1">
          <span aria-hidden="true" className="text-sm text-quiet">
            {name}
          </span>
          {play}
        </div>
      )}
      <p aria-hidden="true" lang={lang} className="written-long">
        {children}
      </p>
    </div>
  );
}

interface Mark {
  text: string;
  line: string;
}

/** The line under what is marked, solid unless the mark says otherwise. */
const LINE = "decoration-[max(2px,0.05em)] underline-offset-[0.14em]";
const WRONG: Mark = { text: "text-bad decoration-dashed", line: "border-bad border-dashed" };
const RIGHT: Mark = { text: "text-good", line: "border-good" };

function Marked({ pieces, beside, mark }: { pieces: Piece[]; beside: Piece[]; mark: Mark }) {
  return pieces.map(({ text, same }, i) => {
    if (same) return <span key={i}>{text}</span>;
    if (text === " ") {
      // A space drawn, since the space itself is what to see.
      return <span key={i} className={`mx-[0.08em] inline-block h-[0.2em] w-[0.4em] border-2 border-t-0 ${mark.line}`} />;
    }
    if (text === "") {
      // Room left for a syllable the other line has.
      return beside[i]!.text === " " ? null : (
        <span key={i} className={`mx-[0.05em] inline-block w-[0.85em] border-b-2 border-dashed ${mark.line}`} />
      );
    }
    return (
      <span key={i} className={`underline ${LINE} ${mark.text}`}>
        {text}
      </span>
    );
  });
}
