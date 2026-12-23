import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { api, type ReviewItem, type VocabItem } from "../api";
import { Ask, type Given } from "../components/Ask";
import { Missed } from "../components/Missed";
import { ModuleDone, ModuleHeader } from "../components/Module";
import { ErrorBox, Loading, Page, secondaryButton, Sitting } from "../components/Page";
import { TypeWord } from "../components/TypeWord";
import type { Asked } from "../missed";
import { firstTries, reviewIds, reviewKey, turnAfter, turnKey, turnsOf, type ReviewPlace, type Turn } from "../place";
import { findRun, shuffle, useLine, useStopwatch, type Pickup } from "../study";
import { TaughtUpTo } from "../taught";
import { SHORT_REVIEW } from "../today";

/** A review to run, and the saved place it goes on from, if any. */
interface Plan {
  cards: Turn<ReviewItem>[];
  short: boolean;
  saved: Pickup<ReviewPlace>["saved"];
}

/** The review left part way, its questions read again, or a new one of what is due. */
async function planReview(short: boolean): Promise<Plan> {
  const saved = await findRun<ReviewPlace>({ mode: "review" });
  const ids = saved && reviewIds(saved.state);
  if (saved && ids && ids.words.length + ids.exercises.length > 0) {
    const cards = turnsOf(saved.state, await api.review(ids), reviewKey);
    if (cards.length > 0) return { cards, short: saved.state.short, saved };
  }
  const due = await api.review();
  // The most overdue come first, which decides what is asked. In which order is
  // chance: side by side as the lesson has them, one gives away the next.
  const asked = shuffle(short ? due.slice(0, SHORT_REVIEW) : due);
  return { cards: asked.map((item) => ({ item, again: 0 })), short, saved: null };
}

/**
 * What is due back: words, typed from their English, and among them patterns, by
 * one question each. What is missed is asked once more at the end, and so is one
 * put right after a slip: it has not been typed right by itself yet. Asking again
 * changes neither the score nor when it is next due, since both go by the first
 * try.
 */
export function ReviewPage() {
  const [params] = useSearchParams();
  const { key: visit } = useLocation();
  const { data, error } = useQuery({
    // Named as a run's own data, so finishing one does not plan it again.
    queryKey: ["pickup", "review", visit],
    queryFn: () => planReview(params.has("short")),
    staleTime: Infinity,
    gcTime: 0,
  });
  // Starting over asks the same things from the first. Most of them are no longer
  // due by then, so planning again would leave them out.
  const [round, setRound] = useState(0);

  if (!data) {
    return (
      <Page title="Review">
        {error ? <ErrorBox error={error} title="Your review couldn’t be loaded" /> : <Loading />}
      </Page>
    );
  }
  if (data.cards.length === 0) {
    return (
      <Page title="Review">
        <h1 className="text-2xl font-semibold tracking-tight">Nothing is due today</h1>
        <p className="mt-2 text-quiet">Words and patterns come back here when it&rsquo;s time to review them.</p>
        <Link to="/" className={`${secondaryButton} mt-5 self-start`}>
          Back to Today
        </Link>
      </Page>
    );
  }
  return (
    <TaughtUpTo>
      <Sitting>
        <Run
          key={round}
          cards={round === 0 ? data.cards : data.cards.filter((c) => c.again === 0)}
          short={data.short}
          pickup={{ saved: round === 0 ? data.saved : null, restart: () => setRound(round + 1) }}
        />
      </Sitting>
    </TaughtUpTo>
  );
}

function Run({
  cards,
  short,
  pickup,
}: {
  cards: Turn<ReviewItem>[];
  short: boolean;
  pickup: Pickup<ReviewPlace>;
}) {
  const run = useLine({ mode: "review" }, pickup, cards, {
    keyOf: ({ item, again }) => turnKey(reviewKey(item), again),
    extra: { short },
  });
  const { items, index, progress, error } = run;
  const watch = useStopwatch();
  const card = items[index];

  if (!card) {
    const missed = firstTries(items, run.marks).filter((t) => !t.right);
    return (
      <>
        <ModuleHeader title="Review" to="/" {...progress} />
        <ModuleDone
          mode="review"
          ends={short}
          finish={run.finish}
          error={error}
          summary={
            missed.length > 0 && (
              <>
                <p>What you missed will be back tomorrow.</p>
                <Missed items={missed.map((t) => t.item.exercise ?? asQuestion(t.item.word!))} />
              </>
            )
          }
        />
      </>
    );
  }

  const { word, exercise } = card.item;
  const answer = (given: Given) => {
    run.answer(
      {
        itemType: word ? "vocab" : "exercise",
        itemId: word ? word.id : exercise.itemId,
        ...given,
        elapsedMs: watch.elapsed(),
      },
      { again: turnAfter(card, given.correct, 1) },
    );
    watch.reset();
  };
  return (
    <>
      <ModuleHeader
        title="Review"
        to="/"
        {...progress}
        again={card.again > 0}
        error={error}
        pickedUp={run.pickedUp}
      />
      {word ? (
        <TypeWord
          key={index}
          word={word}
          onDone={(correct, userAnswer, originalCorrect) =>
            answer({ stage: "typed", correct, originalCorrect, userAnswer })
          }
        />
      ) : (
        <Ask key={index} exercise={exercise} chapterId={exercise.chapterId} onSkip={run.pass} onDone={answer} />
      )}
    </>
  );
}

/** A word as the finish screen lists it. */
const asQuestion = (word: VocabItem): Asked => ({
  kind: "recall",
  prompt: word.english.join(", "),
  answer: [word.korean],
  payload: null,
  english: "",
});
