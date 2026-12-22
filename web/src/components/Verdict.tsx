import type { CSSProperties, ReactNode } from "react";

import { acceptedForms, normalize, spokenText, wantsHangul } from "../answers";
import { explainMistake, type Mistake, type Piece } from "../mistakes";
import { langOf } from "../study";
import { Icon } from "./Icon";
import { SpeakButton } from "./Module";
import { Mixed } from "./Page";

/**
 * What came of an answer. "unknown" is a miss nobody guessed at, and "fixed" a
 * slip put right at the second go.
 */
export type Outcome = "right" | "fixed" | "wrong" | "unknown";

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

interface Shown {
  outcome: Outcome;
  typed: string;
  accepted: string[];
}

function read({ outcome, typed, accepted }: Shown) {
  const answer = shownAnswer(accepted);
  // Letter by letter is for spelling Korean, not for how an English gloss is put.
  const mistake =
    outcome === "wrong" && wantsHangul(accepted) ? explainMistake(typed, accepted) : null;
  const passed = outcome === "right" || outcome === "fixed";
  return { answer, mistake, passed, alsoShown: !passed || normalize(typed) !== normalize(answer) };
}

/**
 * How an answer went, in the place it was given: what was written stays where
 * it was written, the answer goes under it, and only what differs is marked. By
 * a line as well as a color, so it reads without one.
 *
 * It belongs in a `written` box, whose sizes the field and the tiles share, so
 * that nothing moves when this takes over from them.
 */
export function Verdict(shown: Shown) {
  const { outcome, typed } = shown;
  const { answer, mistake, passed, alsoShown } = read(shown);
  const long = isLong(typed, answer);
  const Row = long ? LongRow : ShortRow;
  const play = <Play text={mistake ? mistake.answer.map((p) => p.text).join("") : answer} />;
  const reason = mistake?.reasons.join("; ") || "Not quite";

  return (
    <div style={fit(typed, answer, ...(mistake ? [mistake.typed.map((p) => p.text || "가").join("")] : []))}>
      {outcome !== "unknown" && (
        <Row name={outcome === "wrong" ? "You wrote" : ""} lang={langOf(typed)} play={alsoShown ? null : play}>
          {mistake ? <Marked pieces={mistake.typed} beside={mistake.answer} mark={WRONG} /> : typed}
        </Row>
      )}
      {alsoShown && (
        <Row name="Answer" lang={langOf(answer)} play={play}>
          {mistake ? <Marked pieces={mistake.answer} beside={mistake.typed} mark={RIGHT} /> : answer}
        </Row>
      )}
      <p aria-hidden="true" className="flex min-h-8 items-center justify-center gap-1.5 text-lg sm:min-h-12">
        {passed ? (
          <span className="flex items-center gap-1.5 text-good">
            <Icon d={TICK} />
            {PASSED[outcome]}
          </span>
        ) : (
          outcome === "wrong" && (
            <span className="first-letter:uppercase">
              <Mixed>{reason}</Mixed>
            </span>
          )
        )}
      </p>
    </div>
  );
}

/** The same in words, for the status line a screen reader hears. */
export function VerdictWords(shown: Shown) {
  const { outcome, typed } = shown;
  const { answer, mistake, passed, alsoShown } = read(shown);
  return (
    <>
      {passed ? `${PASSED[outcome]}. ` : missLead(outcome)}
      {alsoShown && <span lang={langOf(answer)}>{answer}</span>}
      {outcome === "wrong" && (
        <>
          . You wrote <span lang={langOf(typed)}>{typed}</span>
        </>
      )}
      {mistake && mistake.reasons.length > 0 && (
        <>
          . <Mixed>{mistake.reasons.join("; ")}</Mixed>
        </>
      )}
    </>
  );
}

const PASSED: Partial<Record<Outcome, string>> = {
  right: "Correct",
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

function Play({ text }: { text: string }) {
  const sound = spokenText(text);
  return sound ? <SpeakButton text={sound} label="Play the answer" className={playLook} /> : null;
}

/** A play button on its own beside a word: a full target, and quiet. */
export const playLook = "h-11 w-11 rounded-full text-ink hover:bg-soft";

interface Mark {
  text: string;
  line: string;
}

const WRONG: Mark = { text: "text-bad decoration-dashed", line: "border-bad border-dashed" };
const RIGHT: Mark = { text: "text-good", line: "border-good" };

function Marked({ pieces, beside, mark }: { pieces: Piece[]; beside: Mistake["typed"]; mark: Mark }) {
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
      <span key={i} className={`underline decoration-[max(2px,0.05em)] underline-offset-[0.14em] ${mark.text}`}>
        {text}
      </span>
    );
  });
}
