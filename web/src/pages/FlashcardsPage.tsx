import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useParams } from "react-router";

import { spokenText } from "../answers";
import { api, type VocabItem } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import {
  BigKorean,
  Dock,
  isChapterId,
  secondaryButtonTall,
  Stage,
  StepButton,
} from "../components/Page";
import { stepName } from "../modules";
import type { Line } from "../place";
import { isSecondClick, useStep } from "../step";
import { shuffle, useLine, usePickup, useStopwatch, type Pickup } from "../study";

type Direction = "ko-en" | "en-ko";

type Place = Line & { direction: Direction };

/** The side chosen last time, offered first the next. This device only. */
const REMEMBER = "korlearn.flashcards.side";

function lastPicked(): Direction | null {
  try {
    const side = localStorage.getItem(REMEMBER);
    return side === "ko-en" || side === "en-ko" ? side : null;
  } catch {
    return null; // Storage can be blocked, and nothing depends on it.
  }
}

function rememberPick(side: Direction) {
  try {
    localStorage.setItem(REMEMBER, side);
  } catch {
    // Asked again next time.
  }
}

export function FlashcardsPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["vocab", chapterId],
    queryFn: () => api.vocab(chapterId),
    enabled: isChapterId(chapterId),
  });

  const pickup = usePickup<Place>({ mode: "vocab_flip", chapterId }, isChapterId(chapterId));
  const [picked, setPicked] = useState<Direction | null>(null);
  // A deck picked up again keeps the side it was started with.
  const direction = pickup.saved?.state.direction ?? picked;

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={isPending || pickup.isPending}
      error={(data ? null : error) || pickup.error}
      empty={data && data.length === 0 ? "This lesson has no vocabulary yet." : undefined}
    >
      {!direction && (
        <DirectionPicker
          chapterId={chapterId}
          onPick={(side) => {
            rememberPick(side);
            setPicked(side);
          }}
          count={data?.length ?? 0}
        />
      )}
      {direction && data && (
        <Deck
          key={pickup.round}
          chapterId={chapterId}
          words={data}
          direction={direction}
          pickup={pickup}
        />
      )}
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
  const [last] = useState(lastPicked);
  // Focus opens on last time's side, so the same again is one Enter.
  const step = useStep<HTMLButtonElement>({ top: true });
  const choice = (side: Direction, name: ReactNode, what: string) => (
    <button
      type="button"
      {...(side === (last ?? "ko-en") ? step : {})}
      onClick={(e) => !isSecondClick(e) && onPick(side)}
      className="flex min-h-[4.5rem] w-full flex-col justify-center rounded-[10px] border border-edge px-5 py-3 text-left transition-colors hover:border-ink active:bg-soft"
    >
      <span className="text-lg font-semibold">{name}</span>
      <span className="text-quiet">{what}</span>
    </button>
  );
  return (
    <>
      <ModuleHeader chapterId={chapterId} title={stepName("vocab_flip")} done={0} total={count} />
      <Stage cue="Which side would you like to see first?">
        {last && <p className="text-quiet">Last time you chose {last === "ko-en" ? "Korean" : "English"}.</p>}
      </Stage>
      <Dock>
        {choice(
          "ko-en",
          <>
            <span lang="ko">한국어</span> first
          </>,
          "Recall the meaning",
        )}
        {choice("en-ko", "English first", "Recall the Korean, the harder direction")}
      </Dock>
    </>
  );
}

const wordId = (word: VocabItem) => word.id;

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
  pickup,
}: {
  chapterId: number;
  words: VocabItem[];
  direction: Direction;
  pickup: Pickup<Place>;
}) {
  const run = useLine({ mode: "vocab_flip", chapterId }, pickup, words, {
    keyOf: wordId,
    extra: { direction },
    arrange: shuffle,
  });
  const { items: deck, index, error } = run;
  const [flipped, setFlipped] = useState(false);
  const back = useRef<HTMLDivElement>(null);
  const watch = useStopwatch();

  const card = deck[index];

  // The button that turns the card goes once it is turned. Focus moves to what
  // it showed, so that is read out and Tab goes on to the two choices.
  useEffect(() => {
    if (flipped) back.current?.focus({ preventScroll: true });
  }, [flipped]);

  function answer(correct: boolean) {
    if (!card) return;
    run.answer({
      itemType: "vocab",
      itemId: card.id,
      stage: "flip",
      correct,
      originalCorrect: correct,
      userAnswer: "",
      elapsedMs: watch.elapsed(),
    });
    setFlipped(false);
    watch.reset();
  }

  // Space flips, 1 and 2 grade. Hands stay off the mouse for a 38-card deck.
  // Space is only taken when focus is on nothing in particular: on a button or
  // link, it does what Space does there.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!card || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === "Space") {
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
    // Every render, so the keys always grade the card on screen.
  });

  if (!card) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title={stepName("vocab_flip")} done={deck.length} total={deck.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="vocab_flip"
          finish={run.finish}
          error={error}
          summary={`You knew ${run.right} of ${deck.length}.`}
        />
      </>
    );
  }

  const koreanFirst = direction === "ko-en";
  // The other side is laid out from the start, unseen, so that turning the card
  // moves nothing.
  const other = `flex w-full flex-col items-center focus:outline-none ${flipped ? "" : "invisible"}`;
  const korean = (
    <>
      <BigKorean>{card.korean}</BigKorean>
      <SpeakButton text={spokenText(card.korean)} />
    </>
  );
  const english = card.english.join(", ");

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title={stepName("vocab_flip")}
        done={index}
        total={deck.length}
        error={error}
        pickedUp={run.pickedUp}
      />

      {/* Tapping the card turns it too. The button below is the same thing for
          the keyboard and a screen reader, so this needs no role. */}
      <div
        className="flex grow cursor-pointer flex-col sm:grow-0"
        onClick={(e) => !isSecondClick(e) && setFlipped((f) => !f)}
      >
        <Stage key={card.id}>
          {koreanFirst ? korean : <p className="text-phrase font-medium">{english}</p>}
          <div ref={back} tabIndex={-1} className={`${other} ${koreanFirst ? "mt-1" : "mt-4"}`}>
            {koreanFirst ? <p className="text-phrase">{english}</p> : korean}
          </div>
        </Stage>
      </div>

      <Dock>
        {flipped ? (
          <div className="flex w-full gap-3 sm:w-[26rem]">
            <Grade name="Didn’t know" keyName="1" onClick={() => answer(false)} />
            <Grade name="Knew it" keyName="2" onClick={() => answer(true)} />
          </div>
        ) : (
          <StepButton onStep={() => setFlipped(true)}>Show the other side</StepButton>
        )}
      </Dock>
    </>
  );
}

/** One of two equal choices. The key that does the same shows only beside a mouse. */
function Grade({ name, keyName, onClick }: { name: string; keyName: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => !isSecondClick(e) && onClick()}
      className={`${secondaryButtonTall} flex-1 text-lg font-semibold`}
    >
      {name}
      <kbd aria-hidden="true" className="hidden font-sans text-sm font-normal text-quiet pointer-fine:inline">
        {keyName}
      </kbd>
    </button>
  );
}
