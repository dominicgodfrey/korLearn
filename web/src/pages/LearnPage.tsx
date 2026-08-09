import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { api, type VocabItem } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { distractors, isCorrect, shuffle, useSession, useStopwatch } from "../study";

/** A word and the rung of the ladder it is currently on. */
interface Card {
  word: VocabItem;
  stage: "mc" | "typed";
}

/** One answer, kept so the checkpoint can show it back. */
interface Result {
  word: VocabItem;
  stage: "mc" | "typed";
  correct: boolean;
  /** What you chose or typed. Empty only if the answer was left blank. */
  given: string;
}

const CHECKPOINT_EVERY = 5;

export function LearnPage() {
  const chapterId = Number(useParams().id);
  const [vocab, lexicon] = useQueries({
    queries: [
      {
        queryKey: ["vocab", chapterId],
        queryFn: () => api.vocab(chapterId),
        enabled: Number.isFinite(chapterId),
      },
      {
        queryKey: ["lexicon", chapterId],
        queryFn: () => api.lexicon(chapterId),
        enabled: Number.isFinite(chapterId),
      },
    ],
  });

  const loading = vocab.isPending || lexicon.isPending;
  const error = vocab.error ?? lexicon.error;

  return (
    <ModuleFrame
      loading={loading}
      error={error}
      empty={vocab.data && vocab.data.length === 0 ? "This chapter has no vocabulary." : undefined}
    >
      {vocab.data && lexicon.data && (
        <Ladder
          chapterId={chapterId}
          words={vocab.data}
          // Every option a learner sees comes from the unlocked set. A
          // distractor from a later chapter would teach that chapter.
          pool={lexicon.data.words.map((w) => w.english[0] ?? "").filter(Boolean)}
        />
      )}
    </ModuleFrame>
  );
}

function Ladder({
  chapterId,
  words,
  pool,
}: {
  chapterId: number;
  words: VocabItem[];
  pool: string[];
}) {
  const [queue, setQueue] = useState<Card[]>(() =>
    shuffle(words).map((word) => ({ word, stage: "mc" as const })),
  );
  const [mastered, setMastered] = useState(0);
  const [answered, setAnswered] = useState(0);
  // The answers since the last checkpoint. Cleared when one is dismissed, so
  // a checkpoint always shows the run you just did rather than the whole
  // session — five rows you can actually read.
  const [recent, setRecent] = useState<Result[]>([]);
  const [checkpoint, setCheckpoint] = useState(false);

  const { record, finish, error } = useSession(chapterId, "vocab_learn");
  const watch = useStopwatch();

  const card = queue[0];

  function next(card: Card, correct: boolean, stage: "mc" | "typed", typed: string, graderSaid: boolean) {
    void record({
      itemType: "vocab",
      itemId: card.word.id,
      stage,
      correct,
      originalCorrect: graderSaid,
      userAnswer: typed,
      elapsedMs: watch.elapsed(),
    });
    watch.reset();

    setQueue((q) => {
      const rest = q.slice(1);
      if (!correct) {
        // A failed typed answer drops back to multiple choice. Retrying the
        // production step on a word you cannot yet recognize just produces a
        // second failure.
        return [...rest, { word: card.word, stage: "mc" }];
      }
      if (stage === "mc") return [...rest, { word: card.word, stage: "typed" }];
      return rest;
    });
    if (correct && stage === "typed") setMastered((n) => n + 1);

    setRecent((r) => [...r, { word: card.word, stage, correct, given: typed }]);
    setAnswered((n) => {
      const total = n + 1;
      if (total % CHECKPOINT_EVERY === 0) setCheckpoint(true);
      return total;
    });
  }

  if (!card) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Learn vocabulary" done={words.length} total={words.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="vocab_learn"
          finish={finish}
          error={error}
          summary={`All ${words.length} words typed correctly, over ${answered} answers.`}
        />
      </>
    );
  }

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title="Learn vocabulary"
        done={mastered}
        total={words.length}
        // Half credit for a word that has passed multiple choice: it is
        // recognized but not yet produced.
        fraction={
          (mastered + queue.filter((c) => c.stage === "typed").length * 0.5) / words.length
        }
      />

      {checkpoint ? (
        <Checkpoint
          mastered={mastered}
          total={words.length}
          remaining={queue.length}
          results={recent}
          onContinue={() => {
            setCheckpoint(false);
            setRecent([]);
          }}
        />
      ) : card.stage === "mc" ? (
        <MultipleChoice
          key={`${card.word.id}-mc-${answered}`}
          word={card.word}
          pool={pool}
          onAnswer={(correct, chosen) => next(card, correct, "mc", chosen, correct)}
        />
      ) : (
        <Typed
          key={`${card.word.id}-typed-${answered}`}
          word={card.word}
          onAnswer={(correct, typed, graderSaid) => next(card, correct, "typed", typed, graderSaid)}
        />
      )}
    </>
  );
}

/**
 * Every few answers, what you just got right and wrong.
 *
 * The list is shown rather than hidden behind a toggle: five rows is a glance,
 * and a wrong answer you have to click to see is a wrong answer you skip. The
 * button is the only thing you must interact with, so it stays a pause rather
 * than a quiz.
 */
function Checkpoint({
  mastered,
  total,
  remaining,
  results,
  onContinue,
}: {
  mastered: number;
  total: number;
  remaining: number;
  results: Result[];
  onContinue: () => void;
}) {
  const right = results.filter((r) => r.correct).length;

  return (
    <div className="rounded-lg border border-stone-300 bg-white px-5 py-6 dark:border-stone-700 dark:bg-stone-900">
      <h2 className="text-lg font-semibold">Checkpoint</h2>
      <p className="mt-1 text-sm text-stone-600 dark:text-stone-300">
        {right} of {results.length} right just now. {mastered} of {total} words typed
        correctly so far, {remaining} still in the deck.
      </p>

      <ul className="mt-4 space-y-2">
        {results.map((r, i) => (
          <li
            key={`${r.word.id}-${i}`}
            className="flex items-baseline gap-3 border-b border-stone-100 pb-2 last:border-0 dark:border-stone-800"
          >
            <span
              aria-label={r.correct ? "correct" : "wrong"}
              className={
                r.correct
                  ? "text-green-700 dark:text-green-400"
                  : "text-red-700 dark:text-red-400"
              }
            >
              {r.correct ? "✓" : "✗"}
            </span>
            <span className="font-korean text-lg">{r.word.korean}</span>
            <span className="text-sm text-stone-500">{r.word.english.join(", ")}</span>
            {!r.correct && (
              <span className="ml-auto shrink-0 text-right text-sm text-stone-500">
                you said{" "}
                <span className={r.stage === "typed" ? "font-korean" : undefined}>
                  {r.given.trim() === "" ? "nothing" : r.given}
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>

      <button
        type="button"
        onClick={onContinue}
        className="mt-5 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
      >
        Keep going
      </button>
    </div>
  );
}

/** Recognition: the Korean word, four English meanings. */
function MultipleChoice({
  word,
  pool,
  onAnswer,
}: {
  word: VocabItem;
  pool: string[];
  onAnswer: (correct: boolean, chosen: string) => void;
}) {
  const answer = word.english[0] ?? "";
  const options = useMemo(
    () => shuffle([answer, ...distractors(answer, pool, 3)]),
    [answer, pool],
  );
  const [chosen, setChosen] = useState<string | null>(null);

  return (
    <div>
      <p className="mb-1 text-xs uppercase tracking-wide text-stone-500">What does this mean?</p>
      <p className="font-korean mb-5 text-4xl">
        {word.korean} <SpeakButton text={word.korean} />
      </p>

      <div className="space-y-2">
        {options.map((option) => {
          const isAnswer = option === answer;
          const picked = chosen === option;
          return (
            <button
              key={option}
              type="button"
              disabled={chosen !== null}
              onClick={() => {
                setChosen(option);
                // A beat to see which option was right before moving on.
                setTimeout(() => onAnswer(isAnswer, option), isAnswer ? 350 : 900);
              }}
              className={[
                "block w-full rounded-md border px-4 py-3 text-left",
                chosen === null
                  ? "border-stone-300 hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
                  : isAnswer
                    ? "border-green-600 bg-green-50 dark:bg-green-950"
                    : picked
                      ? "border-red-500 bg-red-50 dark:bg-red-950"
                      : "border-stone-200 opacity-50 dark:border-stone-800",
              ].join(" ")}
            >
              {option}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Production: the meaning, and you type the Korean. */
function Typed({
  word,
  onAnswer,
}: {
  word: VocabItem;
  onAnswer: (correct: boolean, typed: string, graderSaid: boolean) => void;
}) {
  const [typed, setTyped] = useState("");
  const [verdict, setVerdict] = useState<boolean | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);

  const accepted = [word.korean];

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (verdict !== null) {
          onAnswer(verdict, typed, verdict);
          return;
        }
        setVerdict(isCorrect(typed, accepted));
      }}
    >
      <p className="mb-1 text-xs uppercase tracking-wide text-stone-500">Type this in Korean</p>
      <p className="mb-5 text-3xl">{word.english.join(", ")}</p>

      <input
        ref={input}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        disabled={verdict !== null}
        lang="ko"
        autoComplete="off"
        className="font-korean w-full rounded-md border border-stone-300 bg-white px-4 py-3 text-2xl outline-none focus:border-stone-500 disabled:opacity-70 dark:border-stone-700 dark:bg-stone-900"
        placeholder="한국어"
      />

      {verdict === null ? (
        <button
          type="submit"
          className="mt-4 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
        >
          Check
        </button>
      ) : (
        <div className="mt-4">
          <p className={verdict ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}>
            {verdict ? "Correct." : "Not quite."}{" "}
            <span className="font-korean text-stone-700 dark:text-stone-200">{word.korean}</span>
            {word.notes && <span className="block text-sm text-stone-500">{word.notes}</span>}
          </p>
          <div className="mt-3 flex gap-2">
            <button
              type="submit"
              className="rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
            >
              Continue
            </button>
            {!verdict && (
              // Deterministic matching cannot know that a different spacing or
              // an equally valid form was right. The override is recorded as
              // an override, so how often it is used stays visible.
              <button
                type="button"
                onClick={() => onAnswer(true, typed, false)}
                className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
              >
                I was right
              </button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}
