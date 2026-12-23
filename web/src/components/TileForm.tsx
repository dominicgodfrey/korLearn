import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { DONT_KNOW } from "../api";
import { speak, stopAudio } from "../audio";
import { isTouchFirst } from "../koreanKeys";
import type { Outcome } from "../mistakes";
import { isSecondClick } from "../step";
import { DontKnowButton } from "./KoreanField";
import { useSpeech } from "../speech";
import { Dock, mainButton, Mixed, Stage, StepButton } from "./Page";
import { isPass, Verdict, VerdictWords, type Shown } from "./Verdict";

/**
 * A question answered by tapping tiles in order: the tiles, the line they go to,
 * Check, and what happened. A word is built from its syllables or letters, and a
 * sentence from its words; what the line looks like is theirs to say.
 */
export function TileForm({
  prompt,
  label,
  tiles,
  nameOf,
  used,
  numbered = false,
  line,
  built,
  ready,
  full = false,
  judge,
  shownFor,
  soundOf,
  onPick,
  takeBack,
  onDone,
}: {
  prompt: string;
  /** What to do: "Tap the syllables in order". */
  label: string;
  tiles: string[];
  /** What to call a tile that most voices would skip in silence, as a lone ㅂ. */
  nameOf?: (tile: string) => string;
  /** Whether a tile is on the line. */
  used: (tile: number) => boolean;
  /** Its number picks a tile, for those who have the keys. */
  numbered?: boolean;
  /** The line, given what gives a tile back its focus. */
  line: (focusTile: (tile: number) => void) => ReactNode;
  /** What the line says so far. */
  built: string;
  /** Whether there is something to check. */
  ready: boolean;
  /** Every place is taken, so Check is all that is left. */
  full?: boolean;
  judge: () => Outcome;
  /** The verdict to show. */
  shownFor: (outcome: Outcome) => Shown;
  /** What to play once it is checked, or empty. */
  soundOf: (outcome: Outcome) => string;
  onPick: (tile: number) => void;
  /** Takes the last tile off the line, and says which it was. */
  takeBack: () => number | undefined;
  onDone: (correct: boolean, built: string) => void;
}) {
  const [touch] = useState(isTouchFirst);
  // At the thumbs on a phone. Anywhere wider the Dock follows the question, and
  // tiles in it would leave the button to jump when they go.
  const [inDock] = useState(() => touch && !window.matchMedia("(min-width: 40rem)").matches);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const pool = useRef<HTMLDivElement>(null);
  const check = useRef<HTMLButtonElement>(null);
  const speech = useSpeech();
  const promptId = useId();
  const labelId = useId();

  const tileButton = (i: number) => pool.current?.querySelectorAll("button")[i];
  const focusTile = (i: number) => tileButton(i)?.focus({ preventScroll: true });

  useEffect(() => {
    focusTile(0);
    // What is played at the end is not for the next question.
    return stopAudio;
  }, []);
  useEffect(() => {
    if (full) check.current?.focus({ preventScroll: true });
  }, [full]);

  // A number picks its tile from wherever the focus is, and leaves it on Check,
  // so that a sentence is its numbers and Enter.
  useEffect(() => {
    if (!numbered || outcome) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      const tile = Number(e.key) - 1;
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || tiles[tile] === undefined) return;
      onPick(tile);
      check.current?.focus({ preventScroll: true });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // Every render, so the keys always work on the line as it is.
  });

  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (outcome) return;
    if ((e.key === "Enter" || e.key === " ") && e.repeat) e.preventDefault();
    else if (e.key === "Backspace") {
      const tile = takeBack();
      if (tile !== undefined) focusTile(tile);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      const buttons = [...(pool.current?.querySelectorAll<HTMLElement>("button") ?? [])];
      const from = buttons.indexOf(e.target as HTMLElement);
      if (from < 0) return;
      e.preventDefault();
      buttons[from + (e.key === "ArrowRight" ? 1 : -1)]?.focus();
    }
  }

  function close(outcome: Outcome) {
    setOutcome(outcome);
    const sound = soundOf(outcome);
    if (sound && speech.available) void speak(sound, { sidecar: speech.sidecar });
  }

  function submit() {
    if (outcome) onDone(isPass(outcome), outcome === "unknown" ? DONT_KNOW : built);
    else if (ready) close(judge());
  }

  const shown = outcome && shownFor(outcome);
  const choices = !shown && (
    <div
      ref={pool}
      role="group"
      aria-labelledby={`${promptId} ${labelId}`}
      className={`flex flex-wrap justify-center gap-2 ${inDock ? "pb-2" : "pt-3"}`}
    >
      {tiles.map((tile, i) => (
        <button
          key={i}
          type="button"
          aria-label={nameOf?.(tile)}
          // Stays where it was, empty, so that no other tile moves and the
          // keyboard keeps its place.
          aria-disabled={used(i) || undefined}
          aria-keyshortcuts={numbered ? String(i + 1) : undefined}
          onClick={() => onPick(i)}
          className={`h-14 min-w-14 rounded-[10px] border text-2xl transition-colors ${numbered ? "px-4" : ""} ${
            used(i) ? "cursor-default! border-line text-transparent" : "border-edge hover:border-ink active:bg-soft"
          }`}
        >
          {numbered && (
            <span
              aria-hidden="true"
              className={`mr-2 align-middle text-sm pointer-coarse:hidden ${used(i) ? "" : "text-quiet"}`}
            >
              {i + 1}
            </span>
          )}
          <span lang="ko">{tile}</span>
        </button>
      ))}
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
      <Stage high={touch} cue={<p id={promptId} className="text-balance">{prompt}</p>}>
        <div className="written">
          <p role="status" className="sr-only">
            {shown ? <VerdictWords {...shown} /> : <span lang="ko">{built.trim()}</span>}
          </p>
          {shown ? (
            <Verdict {...shown} />
          ) : (
            <>
              {line(focusTile)}
              <p id={labelId} className="min-h-9 pt-2 text-sm text-quiet">
                <Mixed>{label}</Mixed>
              </p>
              {!inDock && choices}
            </>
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
            aria-disabled={!ready || undefined}
            onClick={(e) => {
              if (isSecondClick(e)) e.preventDefault();
            }}
            className={`${mainButton} aria-disabled:cursor-not-allowed aria-disabled:opacity-40`}
          >
            Check
          </button>
        )}
        <div className="flex min-h-11 justify-center">
          {!shown && <DontKnowButton onGiveUp={() => close("unknown")} />}
        </div>
      </Dock>
    </form>
  );
}
