import { useQueries } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { useParams } from "react-router";

import { acceptedForms, wrongOptions } from "../answers";
import { api, type LexiconWord, type VocabItem } from "../api";
import { Choices } from "../components/Choices";
import { ModuleDone, ModuleFrame, ModuleHeader } from "../components/Module";
import { Dock, isChapterId, Stage, StepButton } from "../components/Page";
import { Tiles } from "../components/Tiles";
import { TypedAnswer } from "../components/TypedAnswer";
import {
  climb,
  dismissCheckpoint,
  ladderFraction,
  ladderProgress,
  restoreLadder,
  startLadder,
  type Answer,
  type Ladder as Place,
} from "../place";
import { shuffle, usePickup, useRun, useStopwatch, type Pickup } from "../study";
import { buildForm, tilesFor } from "../tiles";

/** An answer with its word, as a checkpoint shows it. */
type Result = Omit<Answer, "word"> & { word: VocabItem };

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

  const pickup = usePickup<Place>({ mode: "vocab_learn", chapterId }, isChapterId(chapterId));

  const loading = vocab.isPending || lexicon.isPending || pickup.isPending;
  const error =
    (!vocab.data && vocab.error) || (!lexicon.data && lexicon.error) || pickup.error || null;

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={loading}
      error={error}
      empty={vocab.data && vocab.data.length === 0 ? "This lesson has no vocabulary yet." : undefined}
    >
      {vocab.data && lexicon.data && (
        <Ladder
          key={pickup.round}
          chapterId={chapterId}
          words={vocab.data}
          lexicon={lexicon.data.words}
          pickup={pickup}
        />
      )}
    </ModuleFrame>
  );
}

function Ladder({
  chapterId,
  words: taught,
  lexicon,
  pickup,
}: {
  chapterId: number;
  words: VocabItem[];
  /** Everything taught up to this chapter, which is where wrong options come from. */
  lexicon: LexiconWord[];
  pickup: Pickup<Place>;
}) {
  // The words as they stood when the run opened, which is what its place is
  // about: a lesson reloaded mid-run must not take a word off the ladder.
  const [words] = useState(taught);
  const byId = useMemo(() => new Map(words.map((w) => [w.id, w])), [words]);
  const taughtForms = useMemo(() => lexicon.flatMap((w) => acceptedForms(w.korean)), [lexicon]);
  const buildable = (id: number) => buildForm(byId.get(id)?.korean ?? "") !== null;

  const run = useRun<Place>(
    { mode: "vocab_learn", chapterId },
    () => {
      const ids = words.map((w) => w.id);
      const { saved } = pickup;
      const kept = saved && restoreLadder(saved.state, ids, buildable);
      return kept
        ? { place: kept, sessionId: saved.sessionId }
        : { place: startLadder(shuffle(ids)), sessionId: null };
    },
    ladderProgress,
    pickup.restart,
  );
  const { queue, answered, recent, checkpoint } = run.place;
  const { done: mastered, total } = ladderProgress(run.place);
  const { error } = run;
  const watch = useStopwatch();

  const stage = queue[0]?.stage;
  const word = queue[0] && byId.get(queue[0].word);

  function next(correct: boolean, given: string, graderSaid = correct, fixed = false) {
    if (!word || !stage) return;
    run.answer(
      {
        itemType: "vocab",
        itemId: word.id,
        stage,
        correct,
        originalCorrect: graderSaid,
        userAnswer: given,
        elapsedMs: watch.elapsed(),
      },
      climb(
        run.place,
        { correct, given, fixed },
        { buildable: buildable(word.id), typedBefore: word.typedBefore },
      ),
    );
    watch.reset();
  }

  if (!word) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Learn vocabulary" done={total} total={total} />
        <ModuleDone
          chapterId={chapterId}
          mode="vocab_learn"
          finish={run.finish}
          error={error}
          summary={`All ${total} words typed correctly, over ${answered} answers.`}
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
        pickedUp={run.pickedUp}
        done={mastered}
        total={total}
        fraction={ladderFraction(run.place)}
      />

      {checkpoint ? (
        <Checkpoint
          mastered={mastered}
          total={total}
          results={recent.map((r) => ({ ...r, word: byId.get(r.word)! }))}
          onContinue={() => run.move(dismissCheckpoint(run.place))}
        />
      ) : stage === "mc" ? (
        <Picked key={answered} word={word} lexicon={lexicon} onAnswer={next} />
      ) : stage === "tiles" ? (
        <Built key={answered} word={word} lexicon={lexicon} onAnswer={next} />
      ) : (
        <TypedAnswer
          key={answered}
          label="Type this in Korean"
          prompt={word.english.join(", ")}
          accepted={acceptedForms(word.korean)}
          note={word.notes}
          words={taughtForms}
          onDone={next}
        />
      )}
    </>
  );
}

/**
 * Every few answers, what was missed. What went right has nothing more to say,
 * so it is only counted.
 */
function Checkpoint({
  mastered,
  total,
  results,
  onContinue,
}: {
  mastered: number;
  total: number;
  results: Result[];
  onContinue: () => void;
}) {
  const missed = results.filter((r) => !r.correct);
  const summary = useId();

  return (
    <>
      <Stage high={missed.length > 0}>
        <h2 className="text-3xl font-semibold tracking-tight">Checkpoint</h2>
        <p id={summary} className="mt-3 text-quiet">
          {results.length - missed.length} of {results.length} right just now.
          <br />
          {mastered} of {total} words typed correctly so far.
        </p>
        {missed.length > 0 && (
          <ul aria-label="Missed just now" className="mt-6 w-full border-t border-line text-left">
            {missed.map((r, i) => (
              <li
                key={`${r.word.id}-${i}`}
                className="grid grid-cols-[1fr_auto] items-baseline gap-x-4 border-b border-line py-3"
              >
                <span lang="ko" className="text-xl font-medium">
                  {r.word.korean}
                </span>
                <span className="text-right">{r.word.english.join(", ")}</span>
                <span className="col-span-2 text-sm text-quiet">
                  <Given result={r} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Stage>
      <Dock>
        <StepButton top onStep={onContinue} describedBy={summary}>
          Keep going
        </StepButton>
      </Dock>
    </>
  );
}

function Given({ result: { given, stage, fixed } }: { result: Result }) {
  if (given.trim() === "") return "You didn\u2019t know this one";
  if (stage === "mc") return <>You picked &ldquo;{given}&rdquo;</>;
  return (
    <>
      You wrote <span lang="ko">{given}</span>
      {fixed && ", then fixed it"}
    </>
  );
}

interface AskProps {
  word: VocabItem;
  lexicon: LexiconWord[];
  onAnswer: (correct: boolean, given: string) => void;
}

/** Recognition: the Korean word, four English meanings. */
function Picked({ word, lexicon, onAnswer }: AskProps) {
  const answer = word.english[0] ?? "";
  // Picked once per question, so a re-render never reshuffles what is on screen.
  const [options] = useState(() =>
    shuffle([answer, ...shuffle(wrongOptions(word, lexicon)).slice(0, 3)]),
  );
  return <Choices korean={word.korean} answer={answer} options={options} onDone={onAnswer} />;
}

/** In between: the meaning, and the word's syllables to put in order. */
function Built({ word, lexicon, onAnswer }: AskProps) {
  // Only words that can be built are on this rung; see restoreLadder.
  const form = buildForm(word.korean) ?? word.korean;
  const [tiles] = useState(() => tilesFor(word, form, lexicon, shuffle));
  return (
    <Tiles
      prompt={word.english.join(", ")}
      korean={word.korean}
      form={form}
      tiles={tiles}
      onDone={onAnswer}
    />
  );
}
