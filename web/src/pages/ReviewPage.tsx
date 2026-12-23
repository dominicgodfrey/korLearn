import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";

import { api } from "../api";
import { ModuleDone, ModuleHeader } from "../components/Module";
import { ErrorBox, Loading, Page, secondaryButton, Sitting } from "../components/Page";
import { TypeWord } from "../components/TypeWord";
import { reviewKey, reviewWords, turnsOf, type ReviewCard, type ReviewPlace } from "../place";
import { findRun, shuffle, useLine, useStopwatch, type Pickup } from "../study";
import { TaughtUpTo } from "../taught";
import { SHORT_REVIEW } from "../today";

/** A review to run, and the saved place it goes on from, if any. */
interface Plan {
  cards: ReviewCard[];
  short: boolean;
  saved: Pickup<ReviewPlace>["saved"];
}

/** The review left part way, its words read again, or a new one of what is due. */
async function planReview(short: boolean): Promise<Plan> {
  const saved = await findRun<ReviewPlace>({ mode: "review" });
  const ids = saved ? reviewWords(saved.state) : [];
  if (saved && ids.length > 0) {
    const cards = turnsOf(saved.state, await api.review(ids), (word) => word.id);
    if (cards.length > 0) return { cards, short: saved.state.short, saved };
  }
  const due = await api.review();
  // The most overdue come first, which decides which words are asked. In which
  // order is chance: side by side as the lesson has them, one gives away the next.
  const words = shuffle(short ? due.slice(0, SHORT_REVIEW) : due);
  return { cards: words.map((item) => ({ item, again: 0 })), short, saved: null };
}

/**
 * The words due back, typed from their English. A word missed is asked once
 * more at the end, and so is one put right after a slip: it has not been typed
 * right by itself yet. Asking again changes neither the score nor when the word
 * is next due, since both go by the first try.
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
  // Starting over asks the same words from the first. Most of them are no longer
  // due by then, so planning again would leave them out.
  const [round, setRound] = useState(0);

  if (!data) {
    return (
      <Page title="Review">
        {error ? <ErrorBox error={error} title="Your review couldn't be loaded" /> : <Loading />}
      </Page>
    );
  }
  if (data.cards.length === 0) {
    return (
      <Page title="Review">
        <h1 className="text-2xl font-semibold tracking-tight">No words are due today</h1>
        <p className="mt-2 text-quiet">They come back here when it&rsquo;s time to review them.</p>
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
  cards: ReviewCard[];
  short: boolean;
  pickup: Pickup<ReviewPlace>;
}) {
  const run = useLine({ mode: "review" }, pickup, cards, { keyOf: reviewKey, extra: { short } });
  const { items, index, progress, error } = run;
  const watch = useStopwatch();
  const card = items[index];

  if (!card) {
    const missed = items.filter((c, i) => c.again === 0 && run.marks[i] === false).length;
    return (
      <>
        <ModuleHeader title="Review" to="/" {...progress} />
        <ModuleDone
          mode="review"
          ends={short}
          finish={run.finish}
          error={error}
          summary={
            missed > 0 &&
            `The ${missed === 1 ? "word" : `${missed} words`} you missed will be back tomorrow.`
          }
        />
      </>
    );
  }

  const { item: word, again } = card;
  return (
    <>
      <ModuleHeader
        title="Review"
        to="/"
        {...progress}
        again={again > 0}
        error={error}
        pickedUp={run.pickedUp}
      />
      <TypeWord
        key={index}
        word={word}
        onDone={(correct, typed, graderSaid) => {
          run.answer(
            {
              itemType: "vocab",
              itemId: word.id,
              stage: "typed",
              correct,
              originalCorrect: graderSaid,
              userAnswer: typed,
              elapsedMs: watch.elapsed(),
            },
            { again: correct || again > 0 ? undefined : { item: word, again: 1 } },
          );
          watch.reset();
        }}
      />
    </>
  );
}
