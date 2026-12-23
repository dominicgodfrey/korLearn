import { useState } from "react";

import type { Exercise } from "../api";
import { heldAgainst, matchSentence } from "../mistakes";
import { wordsOf } from "../sentence";
import { shuffle } from "../study";
import { TileForm } from "./TileForm";

/**
 * A sentence to put together from its words, among a few that do not belong: the
 * right words in another shape, as a rule, since choosing the shape is what there
 * is to learn. The words come with their endings on, so where the spaces go is
 * given. How many it takes is not: some of what is right leaves a word out.
 */
export function SentenceTiles({
  exercise: { prompt, answer, payload },
  onDone,
}: {
  exercise: Pick<Exercise, "prompt" | "answer" | "payload">;
  onDone: (correct: boolean, built: string) => void;
}) {
  const [tiles] = useState(() => shuffle([...wordsOf(answer[0] ?? ""), ...(payload?.decoys ?? [])]));
  const [placed, setPlaced] = useState<number[]>([]);
  const built = placed.map((t) => tiles[t]).join(" ");

  function takeBack(at: number): number | undefined {
    setPlaced(placed.filter((_, i) => i !== at));
    return placed[at];
  }

  return (
    <TileForm
      prompt={prompt}
      label="Tap the words in order"
      tiles={tiles}
      used={(i) => placed.includes(i)}
      numbered
      built={built}
      ready={placed.length > 0}
      judge={() => (matchSentence(built, answer) ? "right" : "wrong")}
      shownFor={(outcome) => ({ outcome, ...heldAgainst(outcome, built, answer) })}
      soundOf={(outcome) => heldAgainst(outcome, built, answer).accepted[0]!}
      onPick={(tile) => !placed.includes(tile) && setPlaced([...placed, tile])}
      takeBack={() => takeBack(placed.length - 1)}
      onDone={onDone}
      line={(focusTile) => (
        <div className="flex min-h-[7rem] flex-wrap content-end items-end justify-center gap-x-2 gap-y-1 border-b border-edge pb-1">
          {placed.map((t, at) => (
            <button
              key={t}
              type="button"
              aria-label={`Take back ${tiles[t]}`}
              onClick={() => {
                takeBack(at);
                focusTile(t);
              }}
              className="written-long flex min-h-12 items-center rounded-[10px] px-2 hover:bg-soft"
            >
              <span lang="ko">{tiles[t]}</span>
            </button>
          ))}
        </div>
      )}
    />
  );
}
