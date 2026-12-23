import { useState } from "react";

import { acceptedForms, spokenText } from "../answers";
import { compose, letterName } from "../hangul";
import { blocksOf, unspaced, type Cut } from "../tiles";
import { TileForm } from "./TileForm";
import { fit } from "./Verdict";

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
  const [blocks] = useState(() => blocksOf(form, cut));
  // For each place, which tile is in it. A block has as many as it has tiles.
  const [placed, setPlaced] = useState<(number | null)[]>(() => blocks.flat().map(() => null));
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

  function place(tile: number) {
    if (full || placed.includes(tile)) return;
    const free = placed.indexOf(null);
    setPlaced(placed.map((t, i) => (i === free ? tile : t)));
  }

  function takeBack(from: number): number | undefined {
    const tile = placed[from];
    if (tile == null) return undefined;
    setPlaced(placed.map((t, i) => (i === from ? null : t)));
    return tile;
  }

  return (
    <TileForm
      prompt={prompt}
      label={cut === "letter" ? "Tap the letters in order" : "Tap the syllables in order"}
      tiles={tiles}
      nameOf={cut === "letter" ? letterName : undefined}
      used={(i) => placed.includes(i)}
      built={built}
      ready={full}
      full={full}
      judge={() => (accepted.some((f) => unspaced(f) === unspaced(built)) ? "right" : "wrong")}
      shownFor={(outcome) => ({ outcome, typed: built, accepted })}
      soundOf={(outcome) => (outcome === "unknown" ? spokenText(korean) : "")}
      onPick={place}
      takeBack={() => takeBack(lastOf(placed))}
      onDone={onDone}
      line={(focusTile) => (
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
                  onClick={() => {
                    const tile = takeBack(last);
                    if (tile !== undefined) focusTile(tile);
                  }}
                  className={`${look} border-ink hover:bg-soft`}
                >
                  <span lang="ko">{text}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    />
  );
}
