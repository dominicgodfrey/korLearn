import { useQueries } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { useParams } from "react-router";

import { acceptedForms, normalize, wrongOptions } from "../answers";
import { api, type LexiconWord, type VocabItem } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { eyebrow, isChapterId, StepButton } from "../components/Page";
import { TypedAnswer } from "../components/TypedAnswer";
import { isSecondClick } from "../step";
import { shuffle, useSession, useStopwatch } from "../study";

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

const CHECKPOINT_EVERY = 10;

export function LearnPage() {
  const chapterId = Number(useParams().id);
  const [vocab, lexicon] = useQueries({
    queries: [
      {
        queryKey: ["vocab", chapterId],
        queryFn: () => api.vocab(chapterId),
        enabled: isChapterId(chapterId),
      },
      {
        queryKey: ["lexicon", chapterId],
        queryFn: () => api.lexicon(chapterId),
        enabled: isChapterId(chapterId),
      },
    ],
  });

  const loading = vocab.isPending || lexicon.isPending;
  const error = (!vocab.data && vocab.error) || (!lexicon.data && lexicon.error) || null;

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={loading}
      error={error}
      empty={vocab.data && vocab.data.length === 0 ? "This lesson has no vocabulary yet." : undefined}
    >
      {vocab.data && lexicon.data && (
        <Ladder
          chapterId={chapterId}
          words={vocab.data}
          lexicon={lexicon.data.words}
        />
      )}
    </ModuleFrame>
  );
}

function Ladder({
  chapterId,
  words,
  lexicon,
}: {
  chapterId: number;
  words: VocabItem[];
  /** Everything taught up to this chapter, which is where wrong options come from. */
  lexicon: LexiconWord[];
}) {
  const [queue, setQueue] = useState<Card[]>(() =>
    shuffle(words).map((word) => ({ word, stage: "mc" as const })),
  );
  const [mastered, setMastered] = useState(0);
  const [answered, setAnswered] = useState(0);
  // The answers since the last checkpoint. Cleared when one is dismissed, so
  // a checkpoint always shows the run you just did rather than the whole
  // session — ten rows you can actually read.
  const [recent, setRecent] = useState<Result[]>([]);
  const [checkpoint, setCheckpoint] = useState(false);

  const { record, finish, error } = useSession(chapterId, "vocab_learn", answered);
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
        error={error}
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
          lexicon={lexicon}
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
 * The list is shown rather than hidden behind a toggle: ten rows is a glance,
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
  const summary = useId();

  return (
    <div className="rounded-lg border border-stone-300 bg-white px-5 py-6 dark:border-stone-700 dark:bg-stone-900">
      <h2 className="text-lg font-semibold">Checkpoint</h2>
      <p id={summary} className="mt-1 text-sm text-stone-600 dark:text-stone-300">
        {right} of {results.length} right just now. {mastered} of {total} words typed
        correctly so far, {remaining} still in the deck.
      </p>

      <ul className="mt-4 space-y-2">
        {results.map((r, i) => (
          <li
            key={`${r.word.id}-${i}`}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b border-stone-100 pb-2 last:border-0 dark:border-stone-800"
          >
            <span
              className={
                r.correct
                  ? "text-green-700 dark:text-green-400"
                  : "text-red-700 dark:text-red-400"
              }
            >
              <span aria-hidden="true">{r.correct ? "✓" : "✗"}</span>
              <span className="sr-only">{r.correct ? "Right:" : "Wrong:"}</span>
            </span>
            <span lang="ko" className="text-lg">
              {r.word.korean}
            </span>
            <span className="text-sm text-stone-500 dark:text-stone-400">
              {r.word.english.join(", ")}
            </span>
            {!r.correct && (
              <span className="ml-auto min-w-0 break-words text-right text-sm text-stone-500 dark:text-stone-400">
                You said{" "}
                {r.given.trim() === "" ? (
                  "nothing"
                ) : (
                  <span lang={r.stage === "typed" ? "ko" : undefined}>{r.given}</span>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>

      <StepButton top onStep={onContinue} describedBy={summary} className="mt-5">
        Keep going
      </StepButton>
    </div>
  );
}

/** Recognition: the Korean word, four English meanings. */
function MultipleChoice({
  word,
  lexicon,
  onAnswer,
}: {
  word: VocabItem;
  lexicon: LexiconWord[];
  onAnswer: (correct: boolean, chosen: string) => void;
}) {
  const answer = word.english[0] ?? "";
  // Picked once per question, so a re-render never reshuffles what is on screen.
  const [options] = useState(() =>
    shuffle([answer, ...shuffle(wrongOptions(word, lexicon)).slice(0, 3)]),
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const prompt = useRef<HTMLParagraphElement>(null);
  const timer = useRef<number | undefined>(undefined);

  // Focus starts on the question, so Tab goes straight to the first option
  // and a screen reader reads the word first.
  useEffect(() => prompt.current?.focus(), []);
  // Leaving within the beat before auto-advance must record nothing.
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Options are told apart normalized ("Mr." is "Mr") but shown as written.
  const isAnswer = (option: string) => normalize(option) === normalize(answer);
  const right = chosen !== null && isAnswer(chosen);

  function choose(option: string) {
    if (chosen !== null) return;
    setChosen(option);
    // A right answer moves on after a beat. A wrong one waits for Continue,
    // so there is time to read which option was right.
    if (isAnswer(option)) timer.current = window.setTimeout(() => onAnswer(true, option), 350);
  }

  return (
    <div>
      <p className={`${eyebrow} mb-1`}>What does this mean?</p>
      <div className="mb-5 flex items-center gap-2">
        <p ref={prompt} tabIndex={-1} lang="ko" className="text-4xl focus:outline-none">
          {word.korean}
        </p>
        <SpeakButton text={word.korean} />
      </div>

      <div className="space-y-2">
        {options.map((option) => {
          const correct = isAnswer(option);
          const picked = chosen === option;
          const mark = chosen === null ? null : correct ? "✓" : picked ? "✗" : null;
          return (
            <button
              key={option}
              type="button"
              // aria-disabled rather than disabled: a disabled button drops
              // focus to the page, and the keyboard loses its place.
              aria-disabled={chosen !== null || undefined}
              // The question opens where the last one's button was, and a right
              // answer moves on by itself: a second click was not meant for it.
              onClick={(e) => {
                if (!isSecondClick(e)) choose(option);
              }}
              className={[
                "flex w-full items-baseline gap-2 rounded-md border px-4 py-3 text-left transition-colors",
                chosen === null
                  ? "border-stone-300 hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
                  : correct
                    ? "border-green-600 bg-green-50 dark:bg-green-950"
                    : picked
                      ? "border-red-500 bg-red-50 dark:bg-red-950"
                      : "border-stone-200 text-stone-500 dark:border-stone-800 dark:text-stone-400",
              ].join(" ")}
            >
              <span className="flex-1">{option}</span>
              {mark && (
                <span
                  aria-hidden="true"
                  className={correct ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}
                >
                  {mark}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div role="status" className="mt-4">
        {chosen !== null &&
          (right ? (
            <p className="text-green-700 dark:text-green-400">Correct.</p>
          ) : (
            <p className="text-red-700 dark:text-red-400">
              Not quite. It means{" "}
              <span className="text-stone-800 dark:text-stone-200">&ldquo;{answer}&rdquo;</span>.
            </p>
          ))}
      </div>

      {chosen !== null && !right && (
        <StepButton onStep={() => onAnswer(false, chosen)} className="mt-3">
          Continue
        </StepButton>
      )}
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
  return (
    <TypedAnswer
      label="Type this in Korean"
      prompt={word.english.join(", ")}
      accepted={[...acceptedForms(word.korean), ...word.accept]}
      placeholder="한국어"
      promptClass="mt-1 mb-5 text-3xl"
      inputClass="text-2xl"
      onDone={onAnswer}
      verdict={(correct) => (
        <>
          {correct ? "Correct: " : "Not quite. The answer is "}
          <span lang="ko" className="text-stone-800 dark:text-stone-200">
            {word.korean}
          </span>
          {word.notes && (
            <span className="mt-1 block text-sm text-stone-500 dark:text-stone-400">
              {word.notes}
            </span>
          )}
        </>
      )}
    />
  );
}
