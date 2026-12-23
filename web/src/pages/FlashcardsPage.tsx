import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "react-router";

import { api, type VocabItem } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import {
  BackLink,
  DocTitle,
  isChapterId,
  primaryButtonTall,
  secondaryButtonTall,
} from "../components/Page";
import { isSecondClick } from "../step";
import { shuffle, useSession, useStopwatch } from "../study";

type Direction = "ko-en" | "en-ko";

export function FlashcardsPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["vocab", chapterId],
    queryFn: () => api.vocab(chapterId),
    enabled: isChapterId(chapterId),
  });

  const [direction, setDirection] = useState<Direction | null>(null);

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={isPending}
      error={data ? null : error}
      empty={data && data.length === 0 ? "This lesson has no vocabulary yet." : undefined}
    >
      {!direction && (
        <DirectionPicker chapterId={chapterId} onPick={setDirection} count={data?.length ?? 0} />
      )}
      {direction && data && <Deck chapterId={chapterId} words={data} direction={direction} />}
    </ModuleFrame>
  );
}

function DirectionPicker({
  chapterId,
  onPick,
  count,
}: {
  chapterId: number;
  onPick: (d: Direction) => void;
  count: number;
}) {
  const choice =
    "rounded-md border border-stone-300 px-4 py-3 text-left text-sm transition-colors hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500";
  return (
    <div>
      <DocTitle page="Flashcards" />
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">Flashcards</h1>
        <BackLink to={`/chapters/${chapterId}`}>Lesson</BackLink>
      </div>
      <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
        {count} {count === 1 ? "card" : "cards"}. Which side would you like to see first?
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={(e) => !isSecondClick(e) && onPick("ko-en")} className={choice}>
          <span className="block text-lg">
            <span lang="ko">한국어</span> first
          </span>
          <span className="text-stone-500 dark:text-stone-400">Recall the meaning</span>
        </button>
        <button type="button" onClick={(e) => !isSecondClick(e) && onPick("en-ko")} className={choice}>
          <span className="block text-lg">English first</span>
          <span className="text-stone-500 dark:text-stone-400">
            Recall the Korean, the harder direction
          </span>
        </button>
      </div>
    </div>
  );
}

/** Keys typed into these belong to them, not to the deck's shortcuts. */
function ownsKeys(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      target.closest("a, button, input, textarea, select, [role='button']") !== null)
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
  // Shuffled once per mount: reshuffling would move the deck under the reader
  // between cards, also when the lesson is read again and has changed.
  const [deck] = useState(() => shuffle(words));
  const [index, setIndex] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [knew, setKnew] = useState(0);
  const cardRef = useRef<HTMLButtonElement>(null);

  const { record, finish, error } = useSession(chapterId, "vocab_flip", index);
  const watch = useStopwatch();

  const card = deck[index];

  // The card has focus from the start, so Space works before anything has
  // been clicked.
  useEffect(() => cardRef.current?.focus(), []);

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
      // The grade buttons disappear with the flip; put focus back on the
      // card rather than letting it fall to the page.
      cardRef.current?.focus();
    },
    [card, record, watch],
  );

  // Space flips, 1 and 2 grade. Hands stay off the mouse for a 38-card deck.
  // Space is only taken when focus is on nothing in particular: on the card or
  // any other button or link, it does what Space does there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Space") {
        // On the card itself the button's own Space handling flips it.
        if (e.shiftKey || ownsKeys(e.target)) return;
        e.preventDefault();
        setFlipped((f) => !f);
      } else if (flipped && (e.key === "1" || e.key === "2")) {
        if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
        answer(e.key === "2");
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
          summary={`You knew ${knew} of ${deck.length}.`}
        />
      </>
    );
  }

  const englishText = card.english.join(", ");
  const korean = (
    <span lang="ko" className="text-4xl">
      {card.korean}
    </span>
  );
  const english = <span className="text-3xl">{englishText}</span>;
  const front = direction === "ko-en" ? korean : english;
  const back = direction === "ko-en" ? english : korean;

  return (
    <>
      <ModuleHeader chapterId={chapterId} title="Flashcards" done={index} total={deck.length} error={error} />

      <button
        ref={cardRef}
        type="button"
        onClick={(e) => {
          // A double-click would turn the card and turn it straight back.
          if (!isSecondClick(e)) setFlipped((f) => !f);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.repeat) e.preventDefault();
        }}
        aria-expanded={flipped}
        className="flex min-h-56 w-full flex-col items-center justify-center gap-3 rounded-lg border border-stone-300 bg-white px-6 py-10 text-center dark:border-stone-700 dark:bg-stone-900"
      >
        {front}
        {flipped && (
          <>
            <span aria-hidden="true" className="h-px w-16 bg-stone-300 dark:bg-stone-700" />
            {back}
          </>
        )}
        {!flipped && (
          <span className="text-xs text-stone-500 dark:text-stone-400">
            Click or press Space to flip
          </span>
        )}
      </button>

      {/* The revealed side, read out once when the card turns. */}
      <p aria-live="polite" className="sr-only">
        {flipped &&
          (direction === "ko-en" ? (
            englishText
          ) : (
            <span lang="ko">{card.korean}</span>
          ))}
      </p>

      {flipped ? (
        <div className="mt-4 flex items-center gap-2">
          <SpeakButton text={card.korean} />
          <button
            type="button"
            onClick={() => answer(false)}
            className={`${secondaryButtonTall} flex-1`}
          >
            Didn&rsquo;t know{" "}
            <kbd className="font-sans text-stone-500 dark:text-stone-400">1</kbd>
          </button>
          <button type="button" onClick={() => answer(true)} className={`${primaryButtonTall} flex-1`}>
            Knew it <kbd className="font-sans opacity-60">2</kbd>
          </button>
        </div>
      ) : (
        <p className="mt-4 flex items-center justify-center gap-1 text-sm text-stone-500 dark:text-stone-400">
          {/* English first asks for the Korean, so hearing it waits for the flip. */}
          {direction === "ko-en" && <SpeakButton text={card.korean} />}
          Grade yourself after flipping.
        </p>
      )}
    </>
  );
}
