import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";

import { api, type VocabItem } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { shuffle, useSession, useStopwatch } from "../study";

type Direction = "ko-en" | "en-ko";

export function FlashcardsPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["vocab", chapterId],
    queryFn: () => api.vocab(chapterId),
    enabled: Number.isFinite(chapterId),
  });

  const [direction, setDirection] = useState<Direction | null>(null);

  return (
    <ModuleFrame
      loading={isPending}
      error={error}
      empty={data && data.length === 0 ? "This chapter has no vocabulary." : undefined}
    >
      {!direction && <DirectionPicker onPick={setDirection} count={data?.length ?? 0} />}
      {direction && data && <Deck chapterId={chapterId} words={data} direction={direction} />}
    </ModuleFrame>
  );
}

function DirectionPicker({
  onPick,
  count,
}: {
  onPick: (d: Direction) => void;
  count: number;
}) {
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight">Flashcards</h1>
      <p className="mt-2 text-sm text-stone-500">
        {count} cards. Which side would you like to see first?
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onPick("ko-en")}
          className="rounded-md border border-stone-300 px-4 py-3 text-left hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
        >
          <span className="font-korean block text-lg">한국어 first</span>
          <span className="text-sm text-stone-500">Recall the meaning</span>
        </button>
        <button
          type="button"
          onClick={() => onPick("en-ko")}
          className="rounded-md border border-stone-300 px-4 py-3 text-left hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
        >
          <span className="block text-lg">English first</span>
          <span className="text-sm text-stone-500">Recall the Korean — the harder direction</span>
        </button>
      </div>
    </div>
  );
}

function Deck({
  chapterId,
  words,
  direction,
}: {
  chapterId: number;
  words: VocabItem[];
  direction: Direction;
}) {
  // Shuffled once per mount: reshuffling on every render would move the deck
  // under the reader between cards.
  const deck = useMemo(() => shuffle(words), [words]);
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [knew, setKnew] = useState(0);

  const { record, finish, error } = useSession(chapterId, "vocab_flip");
  const watch = useStopwatch();

  const card = deck[index];

  const answer = useCallback(
    (correct: boolean) => {
      if (!card) return;
      void record({
        itemType: "vocab",
        itemId: card.id,
        stage: "flip",
        correct,
        originalCorrect: correct,
        userAnswer: "",
        elapsedMs: watch.elapsed(),
      });
      if (correct) setKnew((n) => n + 1);
      setFlipped(false);
      setIndex((i) => i + 1);
      watch.reset();
    },
    [card, record, watch],
  );

  // Space flips, 1 and 2 grade. Hands stay off the mouse for a 38-card deck.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card) return;
      if (e.code === "Space") {
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && e.key === "1") {
        answer(false);
      } else if (flipped && e.key === "2") {
        answer(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [card, flipped, answer]);

  if (!card) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Flashcards" done={deck.length} total={deck.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="vocab_flip"
          finish={finish}
          error={error}
          summary={`You knew ${knew} of ${deck.length} without flipping.`}
        />
      </>
    );
  }

  const korean = <span className="font-korean text-4xl">{card.korean}</span>;
  const english = <span className="text-3xl">{card.english.join(", ")}</span>;
  const front = direction === "ko-en" ? korean : english;
  const back = direction === "ko-en" ? english : korean;

  return (
    <>
      <ModuleHeader chapterId={chapterId} title="Flashcards" done={index} total={deck.length} />

      <button
        type="button"
        onClick={() => setFlipped((f) => !f)}
        className="flex min-h-56 w-full flex-col items-center justify-center gap-3 rounded-lg border border-stone-300 bg-white px-6 py-10 text-center dark:border-stone-700 dark:bg-stone-900"
      >
        {front}
        {flipped && (
          <>
            <span className="h-px w-16 bg-stone-300 dark:bg-stone-700" />
            {back}
          </>
        )}
        {!flipped && <span className="text-xs text-stone-400">click or press space to flip</span>}
      </button>

      {flipped ? (
        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={() => answer(false)}
            className="flex-1 rounded-md border border-stone-300 px-4 py-3 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
          >
            Didn&rsquo;t know <span className="text-stone-400">(1)</span>
          </button>
          <button
            type="button"
            onClick={() => answer(true)}
            className="flex-1 rounded-md bg-stone-800 px-4 py-3 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
          >
            Knew it <span className="opacity-60">(2)</span>
          </button>
        </div>
      ) : (
        <p className="mt-4 text-center text-sm text-stone-500">
          <SpeakButton text={card.korean} /> Grade yourself after flipping.
        </p>
      )}
    </>
  );
}
