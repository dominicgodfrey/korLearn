import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

import { acceptedForms, spokenText } from "../answers";
import { DONT_KNOW } from "../api";
import { speak } from "../audio";
import { isTouchFirst } from "../koreanKeys";
import { isSecondClick } from "../step";
import { unspaced } from "../tiles";
import { DontKnowButton } from "./KoreanField";
import { useSpeech } from "../speech";
import { Dock, mainButton, Stage, StepButton } from "./Page";
import { fit, Verdict, VerdictWords, type Outcome } from "./Verdict";

/**
 * A word to build by tapping its syllables in order: more than picking it out,
 * and less than typing it. There is a place for every syllable, a tapped tile
 * goes in the first one free, and tapping it there takes it back.
 */
export function Tiles({
  prompt,
  korean,
  form,
  tiles,
  onDone,
}: {
  prompt: string;
  /** The entry, and the one form of it that the places are for. */
  korean: string;
  form: string;
  tiles: string[];
  onDone: (correct: boolean, built: string) => void;
}) {
  const [touch] = useState(isTouchFirst);
  // At the thumbs on a phone. Anywhere wider the Dock follows the question, and
  // tiles in it would leave the button to jump when they go.
  const [inDock] = useState(() => touch && !window.matchMedia("(min-width: 40rem)").matches);
  // For each place, which tile is in it.
  const [placed, setPlaced] = useState<(number | null)[]>(() => [...unspaced(form)].map(() => null));
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const pool = useRef<HTMLDivElement>(null);
  const check = useRef<HTMLButtonElement>(null);
  const speech = useSpeech();
  const promptId = useId();
  const labelId = useId();
  const accepted = acceptedForms(korean);

  // The spaces of the form are given, so they are put back for what is shown.
  let at = 0;
  const cells = [...form].map((c) => (c === " " ? null : at++));
  const built = cells.map((i) => (i === null ? " " : (tiles[placed[i] ?? -1] ?? ""))).join("");
  const full = !placed.includes(null);

  const tileButton = (i: number) => pool.current?.querySelectorAll("button")[i];

  useEffect(() => tileButton(0)?.focus({ preventScroll: true }), []);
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
    else if (e.key === "Backspace") takeBack(placed.reduce<number>((last, t, i) => (t === null ? last : i), -1));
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
      {tiles.map((syllable, i) => {
        const used = placed.includes(i);
        return (
          <button
            key={i}
            type="button"
            lang="ko"
            // Stays where it was, empty, so that no other tile moves and the
            // keyboard keeps its place.
            aria-disabled={used || undefined}
            onClick={() => place(i)}
            className={`h-14 min-w-14 rounded-[10px] border text-2xl transition-colors ${
              used ? "cursor-default! border-line text-transparent" : "border-edge hover:border-ink active:bg-soft"
            }`}
          >
            {syllable}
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
                {cells.map((i, c) => {
                  if (i === null) return <span key={c} className="w-3" />;
                  const tile = placed[i];
                  const look = "written-text flex min-w-11 max-w-24 basis-[1.1em] items-center justify-center border-b";
                  return tile == null ? (
                    <span key={c} className={`${look} border-edge`} />
                  ) : (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Take back ${tiles[tile]}`}
                      onClick={() => takeBack(i)}
                      className={`${look} border-ink hover:bg-soft`}
                    >
                      <span lang="ko">{tiles[tile]}</span>
                    </button>
                  );
                })}
              </div>
              <p id={labelId} className="min-h-9 pt-2 text-sm text-quiet">
                Tap the syllables in order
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
