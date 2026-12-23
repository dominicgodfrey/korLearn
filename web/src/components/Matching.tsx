import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import type { Exercise } from "../api";
import { isSecondClick } from "../step";
import { langOf, shuffle } from "../study";
import { Dock, Mixed, Stage, StepButton } from "./Page";

type Side = "left" | "right";

/** Where an item of a matching exercise is: its column, and its row in it. */
interface Spot {
  side: Side;
  row: number;
}

/**
 * Tap an item, then its match on the other side, starting from either. A right
 * pair is joined by a line and stays; a wrong one lets go and says so. It is
 * scored correct only if it was completed without a single wrong pair —
 * otherwise "matching" would score 100% for anyone willing to tap every
 * combination.
 */
export function Matching({
  exercise,
  onDone,
}: {
  exercise: Pick<Exercise, "prompt" | "payload">;
  onDone: (correct: boolean) => void;
}) {
  const pairs = useMemo(() => exercise.payload?.pairs ?? [], [exercise]);
  const lefts = pairs.map(([l]) => l);
  const rights = useMemo(() => shuffle(pairs.map(([, r]) => r)), [pairs]);
  const texts = { left: lefts, right: rights };
  /** The row of an item's match, on the other side. */
  const matchOf = ({ side, row }: Spot) =>
    side === "left"
      ? rights.indexOf(pairs[row]![1])
      : pairs.findIndex(([, r]) => r === rights[row]);

  const [picked, setPicked] = useState<Spot | null>(null);
  // Matched pairs, by their row on the left.
  const [matched, setMatched] = useState<number[]>([]);
  // The pair that did not match is marked briefly; the message about it stays
  // until the next pick, long enough to read.
  const [wrong, setWrong] = useState<{ left: number; right: number } | null>(null);
  const [missed, setMissed] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const flash = useRef<number | undefined>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  const items = useRef<Record<Side, (HTMLButtonElement | null)[]>>({ left: [], right: [] });

  // Focus starts on the question, as it does for every other kind.
  useEffect(() => {
    heading.current?.focus();
    return () => window.clearTimeout(flash.current);
  }, []);

  const complete = matched.length === pairs.length && pairs.length > 0;
  const isDone = (spot: Spot) => matched.includes(spot.side === "left" ? spot.row : matchOf(spot));
  const isPicked = (spot: Spot) => picked?.side === spot.side && picked.row === spot.row;

  function choose(spot: Spot) {
    if (isDone(spot)) return;
    setMissed(false);
    if (!picked || picked.side === spot.side) {
      setPicked(isPicked(spot) ? null : spot);
      return;
    }
    setPicked(null);
    const pair = { [spot.side]: spot.row, [picked.side]: picked.row } as Record<Side, number>;
    if (matchOf(spot) === picked.row) {
      setMatched((m) => [...m, pair.left]);
      setWrong(null);
      return;
    }
    setMistakes((n) => n + 1);
    setMissed(true);
    setWrong(pair);
    window.clearTimeout(flash.current);
    flash.current = window.setTimeout(() => setWrong(null), 600);
  }

  // The arrows move between items the way they look on screen. Tab still goes
  // through them all.
  function onArrow(e: KeyboardEvent, { side, row }: Spot) {
    const to =
      e.key === "ArrowDown"
        ? items.current[side][row + 1]
        : e.key === "ArrowUp"
          ? items.current[side][row - 1]
          : e.key === "ArrowRight" || e.key === "ArrowLeft"
            ? items.current[e.key === "ArrowRight" ? "right" : "left"][row]
            : undefined;
    if (!to) return;
    e.preventDefault();
    to.focus();
  }

  const last = matched.at(-1);
  const column = (side: Side) => (
    // Rows of one height on both sides, whatever wraps, so a line between two
    // of them is drawn from their positions alone.
    <div className="grid auto-rows-fr">
      {texts[side].map((text, row) => {
        const spot = { side, row };
        const done = isDone(spot);
        const look = done
          ? "border-good"
          : isPicked(spot)
            ? "border-ink bg-ink text-on-ink"
            : wrong?.[side] === row
              ? "border-bad bg-bad-soft text-bad"
              : "border-edge hover:border-ink active:bg-soft";
        return (
          <div key={text} className="flex py-1">
            <button
              ref={(el) => {
                items.current[side][row] = el;
              }}
              type="button"
              aria-pressed={isPicked(spot)}
              // aria-disabled, not disabled: a matched item keeps focus instead
              // of dropping it to the page.
              aria-disabled={done || undefined}
              onClick={(e) => !isSecondClick(e) && choose(spot)}
              onKeyDown={(e) => onArrow(e, spot)}
              className={`flex min-h-12 w-full min-w-0 items-center justify-center rounded-[10px] border px-2 py-1.5 text-center leading-snug transition-colors ${look}`}
            >
              <span lang={langOf(text)} className={`min-w-0 break-words ${langOf(text) ? "text-2xl" : "text-[1.0625rem]"}`}>
                {text}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      <Stage
        high
        cue={
          <h2 ref={heading} tabIndex={-1} className="focus:outline-none">
            <Mixed>{exercise.prompt}</Mixed>
          </h2>
        }
      >
        <p className="text-quiet">Choose one from each side.</p>
        <div className="mt-6 grid w-full grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,1fr)]">
          {column("left")}
          <div className="relative">
            <svg
              aria-hidden="true"
              viewBox={`0 0 1 ${pairs.length}`}
              preserveAspectRatio="none"
              className="absolute inset-0 h-full w-full"
            >
              {matched.map((row) => (
                <line
                  key={row}
                  x1={0}
                  y1={row + 0.5}
                  x2={1}
                  y2={matchOf({ side: "left", row }) + 0.5}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={2}
                  className="stroke-good"
                />
              ))}
            </svg>
          </div>
          {column("right")}
        </div>
      </Stage>

      <Dock>
        {/* Its room is kept, so nothing moves when there is something to say. */}
        <div role="status" className="flex min-h-11 items-center">
          {complete ? (
            <p>
              {mistakes === 0
                ? "All matched, no mistakes."
                : `All matched, after ${mistakes} wrong ${mistakes === 1 ? "pick" : "picks"}.`}
            </p>
          ) : missed ? (
            <p className="text-bad">Not a match. Try again.</p>
          ) : (
            last !== undefined && (
              // On screen the line between them says it.
              <p className="sr-only">
                Matched: <Mixed>{pairs[last]!.join(", ")}</Mixed>
              </p>
            )
          )}
        </div>
        <div className="flex min-h-14 w-full justify-center">
          {complete && <StepButton onStep={() => onDone(mistakes === 0)}>Continue</StepButton>}
        </div>
      </Dock>
    </>
  );
}
