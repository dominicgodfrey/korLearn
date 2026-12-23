import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { acceptedForms, spokenText } from "../answers";
import { DONT_KNOW } from "../api";
import { speak, stopAudio } from "../audio";
import { compose, letterName } from "../hangul";
import { isTouchFirst } from "../koreanKeys";
import { isSecondClick } from "../step";
import { blocksOf, unspaced, type Cut } from "../tiles";
import { DontKnowButton } from "./KoreanField";
import { useSpeech } from "../speech";
import { Dock, mainButton, Stage, StepButton } from "./Page";
import { fit, Verdict, VerdictWords, type Outcome } from "./Verdict";

/** The last place with a tile in it, or -1. */
const lastOf = (places: (number | null)[]) =>
  places.reduce<number>((last, t, i) => (t === null ? last : i), -1);

/**
 * A word to build by tapping its tiles in order: more than picking it out, and
 * less than typing it. A tapped tile goes in the first place free, and tapping
 * it there takes it back. Cut into letters, a block is put together as they come
 * in, the way typing does it, and tapping it takes its last one back.
 */
export function Tiles({
  prompt,
  korean,
  form,
  cut,
  tiles,
  onDone,
}: {
  prompt: string;
  /** The entry, and the one form of it that the places are for. */
  korean: string;
  form: string;
  cut: Cut;
  tiles: string[];
  onDone: (correct: boolean, built: string) => void;
}) {
  const [touch] = useState(isTouchFirst);
  // At the thumbs on a phone. Anywhere wider the Dock follows the question, and
  // tiles in it would leave the button to jump when they go.
  const [inDock] = useState(() => touch && !window.matchMedia("(min-width: 40rem)").matches);
  const [blocks] = useState(() => blocksOf(form, cut));
  // For each place, which tile is in it. A block has as many as it has tiles.
  const [placed, setPlaced] = useState<(number | null)[]>(() => blocks.flat().map(() => null));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const pool = useRef<HTMLDivElement>(null);
  const check = useRef<HTMLButtonElement>(null);
  const speech = useSpeech();
  const promptId = useId();
  const labelId = useId();
  const accepted = acceptedForms(korean);

  const starts = blocks.map((_, i) => blocks.slice(0, i).flat().length);
  /** What is in a block so far, and the last place filled in it. */
  const inBlock = (b: number) => {
    const from = starts[b]!;
    const filled = placed.slice(from, from + blocks[b]!.length);
    const last = lastOf(filled);
    return {
      text: compose(filled.map((t) => (t === null ? "" : tiles[t]!))),
      last: last < 0 ? null : from + last,
    };
  };
  // The spaces of the form are given, so they are put back for what is shown.
  let at = 0;
  const cells = [...form].map((c) => (c === " " ? null : at++));
  const built = cells.map((b) => (b === null ? " " : inBlock(b).text)).join("");
  const full = !placed.includes(null);

  const tileButton = (i: number) => pool.current?.querySelectorAll("button")[i];

  useEffect(() => {
    tileButton(0)?.focus({ preventScroll: true });
    // The answer, played after giving up, is not for the next question.
    return stopAudio;
  }, []);
  useEffect(() => {
    if (full) check.current?.focus({ preventScroll: true });
  }, [full]);

  function place(tile: number) {
    if (full || placed.includes(tile)) return;
    const free = placed.indexOf(null);
    setPlaced(placed.map((t, i) => (i === free ? tile : t)));
  }

  function takeBack(from: number) {
    const tile = placed[from];
    if (tile == null) return;
    setPlaced(placed.map((t, i) => (i === from ? null : t)));
    tileButton(tile)?.focus({ preventScroll: true });
  }

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (outcome) return;
    if ((e.key === "Enter" || e.key === " ") && e.repeat) e.preventDefault();
    else if (e.key === "Backspace") takeBack(lastOf(placed));
    else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const buttons = [...(pool.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      const from = buttons.indexOf(e.target as HTMLElement);
      if (from < 0) return;
      e.preventDefault();
      buttons[from + (e.key === "ArrowRight" ? 1 : -1)]?.focus();
    }
  }

  function submit() {
    if (outcome) onDone(outcome === "right", outcome === "unknown" ? DONT_KNOW : built);
    else if (full) setOutcome(accepted.some((f) => unspaced(f) === unspaced(built)) ? "right" : "wrong");
  }

  function giveUp() {
    setOutcome("unknown");
    const sound = spokenText(korean);
    if (sound && speech.available) void speak(sound, { sidecar: speech.sidecar });
  }

  const shown = outcome && { outcome, typed: built, accepted };
  const choices = !shown && (
    <div
      ref={pool}
      role="group"
      aria-labelledby={`${promptId} ${labelId}`}
      className={`flex flex-wrap justify-center gap-2 ${inDock ? "pb-2" : "pt-3"}`}
    >
      {tiles.map((tile, i) => {
        const used = placed.includes(i);
        return (
          <button
            key={i}
            type="button"
            aria-label={cut === "letter" ? letterName(tile) : undefined}
            // Stays where it was, empty, so that no other tile moves and the
            // keyboard keeps its place.
            aria-disabled={used || undefined}
            onClick={() => place(i)}
            className={`h-14 min-w-14 rounded-[10px] border text-2xl transition-colors ${
              used ? "cursor-default! border-line text-transparent" : "border-edge hover:border-ink active:bg-soft"
            }`}
          >
            <span lang="ko">{tile}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <form
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="flex grow flex-col sm:grow-0"
    >
      <Stage high={touch} cue={<p id={promptId}>{prompt}</p>}>
        <div className="written">
          <p role="status" className="sr-only">
            {shown ? <VerdictWords {...shown} /> : <span lang="ko">{built.trim()}</span>}
          </p>
          {shown ? (
            <Verdict {...shown} />
          ) : (
            <div style={fit(form)}>
              <div className="written-row flex items-stretch justify-center gap-1.5">
                {cells.map((b, c) => {
                  if (b === null) return <span key={c} className="w-3" />;
                  const { text, last } = inBlock(b);
                  const look = "written-text flex min-w-11 max-w-24 basis-[1.1em] items-center justify-center border-b";
                  return last === null ? (
                    <span key={c} className={`${look} border-edge`} />
                  ) : (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Take back ${letterName(tiles[placed[last]!]!)}`}
                      onClick={() => takeBack(last)}
                      className={`${look} border-ink hover:bg-soft`}
                    >
                      <span lang="ko">{text}</span>
                    </button>
                  );
                })}
              </div>
              <p id={labelId} className="min-h-9 pt-2 text-sm text-quiet">
                {cut === "letter" ? "Tap the letters in order" : "Tap the syllables in order"}
              </p>
              {!inDock && choices}
            </div>
          )}
        </div>
      </Stage>
      <Dock>
        {inDock && choices}
        {shown ? (
          <StepButton>Continue</StepButton>
        ) : (
          <button
            ref={check}
            type="submit"
            // Not disabled until there is something to check: it is where focus
            // goes as the last tile lands.
            aria-disabled={!full || undefined}
            onClick={(e) => {
              if (isSecondClick(e)) e.preventDefault();
            }}
            className={`${mainButton} aria-disabled:cursor-not-allowed aria-disabled:opacity-40`}
          >
            Check
          </button>
        )}
        <div className="flex min-h-11 justify-center">{!shown && <DontKnowButton onGiveUp={giveUp} />}</div>
      </Dock>
    </form>
  );
}
