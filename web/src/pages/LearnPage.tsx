import { useQueries } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";

import { wrongOptions } from "../answers";
import { api, type LexiconWord, type VocabItem } from "../api";
import { Choices } from "../components/Choices";
import { Meet } from "../components/Meet";
import { ModuleDone, ModuleFrame, ModuleHeader } from "../components/Module";
import { Dock, isChapterId, Loading, quietButton, Stage, StepButton } from "../components/Page";
import { Tiles } from "../components/Tiles";
import { TypeWord } from "../components/TypeWord";
import { allKeys } from "../hangul";
import { stepName, teachesLetters } from "../modules";
import {
  climb,
  ladderFraction,
  ladderProgress,
  met,
  nextSet,
  restoreLadder,
  startLadder,
  type Answer,
  type Ladder as Place,
  type Steps,
} from "../place";
import { isSecondClick } from "../step";
import { shuffle, usePickup, useRun, useStopwatch, type Pickup } from "../study";
import { useTaught } from "../taught";
import { buildForm, cutOf, tilesFor } from "../tiles";

/** An answer with its word, as a checkpoint shows it. */
type Result = Omit<Answer, "word"> & { word: VocabItem };

/** The word a question is about: as the lesson lists it, or as it is said. */
const asked = (word: VocabItem, said?: boolean): VocabItem =>
  said && word.say
    ? { ...word, korean: word.say.korean, english: [word.say.english], accept: [], notes: "" }
    : word;

export function LearnPage() {
  const chapterId = Number(useParams().id);
  const [chapter, vocab, lexicon] = useQueries({
    queries: [
      {
        queryKey: ["chapter", chapterId],
        queryFn: () => api.chapter(chapterId),
        enabled: isChapterId(chapterId),
      },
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

  const loading = [chapter, vocab, lexicon, pickup].some((q) => q.isPending);
  const error =
    [chapter, vocab, lexicon].map((q) => !q.data && q.error).find(Boolean) || pickup.error || null;

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={loading}
      error={error}
      empty={vocab.data && vocab.data.length === 0 ? "This lesson has no vocabulary yet." : undefined}
    >
      {chapter.data && vocab.data && lexicon.data && (
        <Ladder
          key={pickup.round}
          chapterId={chapterId}
          words={vocab.data}
          lexicon={lexicon.data.words}
          letters={teachesLetters(chapter.data.counts)}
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
  letters,
  pickup,
}: {
  chapterId: number;
  words: VocabItem[];
  /** Everything taught up to this chapter, which is where wrong options come from. */
  lexicon: LexiconWord[];
  /** Whether this lesson teaches the letters themselves. */
  letters: boolean;
  pickup: Pickup<Place>;
}) {
  // The words as they stood when the run opened, which is what its place is
  // about: a lesson reloaded mid-run must not take a word off the ladder.
  const [words] = useState(taught);
  const byId = useMemo(() => new Map(words.map((w) => [w.id, w])), [words]);
  const navigate = useNavigate();
  const stepsUp = (korean: string, typedBefore: boolean) => {
    const form = buildForm(korean);
    return {
      buildable: form !== null,
      typedBefore,
      easy: form !== null && !letters && cutOf(form, letters) === "letter",
    };
  };
  const stepsOf = (id: number): Steps => {
    const { korean = "", say = null, typedBefore = false } = byId.get(id) ?? {};
    return {
      ...stepsUp(korean, typedBefore),
      ...(say && { said: stepsUp(say.korean, typedBefore) }),
    };
  };

  const run = useRun<Place>(
    { mode: "vocab_learn", chapterId },
    () => {
      const ids = words.map((w) => w.id);
      const { saved } = pickup;
      const kept = saved && restoreLadder(saved.state, ids, stepsOf, shuffle);
      return kept
        ? { place: kept, sessionId: saved.sessionId }
        : { place: startLadder(ids, stepsOf, shuffle), sessionId: null };
    },
    ladderProgress,
    pickup.restart,
  );
  const { place, error } = run;
  const { queue, meet, answered, checkpoint } = place;
  const { done: mastered, total } = ladderProgress(place);
  const watch = useStopwatch();

  // The new words of this set, which are all still to be picked when it opens.
  const fresh = queue.filter((c) => c.stage === "mc" && !stepsOf(c.word).typedBefore).length;
  const meeting = byId.get(meet[0] ?? 0);
  const stage = queue[0]?.stage;
  const listed = byId.get(queue[0]?.word ?? 0);
  const word = listed && asked(listed, queue[0]?.said);
  const missed = missedIn(place.recent).map((r) => ({ ...r, word: asked(byId.get(r.word)!, r.said) }));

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
      climb(place, { correct, given, fixed }, stepsOf(word.id)),
    );
    watch.reset();
  }

  if (!word && !checkpoint) {
    return (
      <>
        <ModuleHeader chapterId={chapterId} title={stepName("vocab_learn")} done={total} total={total} />
        <ModuleDone
          chapterId={chapterId}
          mode="vocab_learn"
          finish={run.finish}
          error={error}
          summary={
            <>
              All {total} words typed correctly, over {answered} answers.
              <Missed results={missed} />
            </>
          }
        />
      </>
    );
  }

  const goOn = () => {
    run.move(nextSet(place, stepsOf, shuffle));
    watch.reset();
  };

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title={stepName("vocab_learn")}
        error={error}
        pickedUp={run.pickedUp}
        done={mastered}
        total={total}
        fraction={ladderFraction(place)}
      />

      {checkpoint ? (
        <Checkpoint
          mastered={mastered}
          total={total}
          missed={missed}
          onContinue={goOn}
          // Coming back opens on the next words, not on this again.
          onStop={() => {
            goOn();
            void navigate(`/chapters/${chapterId}`);
          }}
        />
      ) : meeting ? (
        <Meet
          key={meeting.id}
          word={meeting}
          number={fresh - meet.length + 1}
          of={fresh}
          onNext={() => {
            // Kept from the first one on: a set of words met is something to lose.
            run.move(met(place), true);
            watch.reset();
          }}
        />
      ) : stage === "mc" ? (
        <Picked key={answered} word={word!} known={knownBy(place, words)} lexicon={lexicon} onAnswer={next} />
      ) : stage === "tiles" ? (
        <Built key={answered} word={word!} lexicon={lexicon} letters={letters} onAnswer={next} />
      ) : (
        <TypeWord key={answered} word={word!} onDone={next} />
      )}
    </>
  );
}

/** The words of this lesson that have been on screen by now. */
function knownBy({ later }: Place, words: VocabItem[]): VocabItem[] {
  const unseen = new Set(later);
  return words.filter((w) => !unseen.has(w.id));
}

/** What was missed, each word once, as it went the first time. How it is said is a word of its own here. */
function missedIn(recent: Answer[]): Answer[] {
  const first = new Map<string, Answer>();
  const key = (r: Answer) => `${r.word}${r.said ?? ""}`;
  for (const r of recent) if (!r.correct && !first.has(key(r))) first.set(key(r), r);
  return [...first.values()];
}

/**
 * The end of a set: what was missed in it, and a good place to stop. What went
 * right has nothing more to say.
 */
function Checkpoint({
  mastered,
  total,
  missed,
  onContinue,
  onStop,
}: {
  mastered: number;
  total: number;
  missed: Result[];
  onContinue: () => void;
  onStop: () => void;
}) {
  const summary = useId();

  return (
    <>
      <Stage high={missed.length > 0}>
        <h2 className="text-3xl font-semibold tracking-tight">Checkpoint</h2>
        <p id={summary} className="mt-3 text-quiet">
          {mastered} of {total} words done.
          <br />
          {missed.length === 0 ? "Nothing missed in these." : "These gave you some trouble."}
        </p>
        <Missed results={missed} />
      </Stage>
      <Dock>
        <StepButton top onStep={onContinue} describedBy={summary}>
          Keep going
        </StepButton>
        <button type="button" onClick={(e) => !isSecondClick(e) && onStop()} className={quietButton}>
          Stop here for now
        </button>
      </Dock>
    </>
  );
}

function Missed({ results }: { results: Result[] }) {
  if (results.length === 0) return null;
  return (
    <ul aria-label="Missed just now" className="mt-6 w-full border-t border-line text-left text-ink">
      {results.map((r) => (
        <li
          key={`${r.word.id}${r.said ?? ""}`}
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
function Picked({ word, known, lexicon, onAnswer }: AskProps & { known: VocabItem[] }) {
  const answer = word.english[0] ?? "";
  // Picked once per question, so a re-render never reshuffles what is on screen.
  // Meanings from this lesson come first, and none that has not been shown yet
  // while there are others: a meaning never seen gives itself away as wrong.
  const [options] = useState(() => {
    const seen = shuffle(wrongOptions(word, known));
    const rest = shuffle(wrongOptions(word, [...known, ...lexicon])).filter((o) => !seen.includes(o));
    return shuffle([answer, ...[...seen, ...rest].slice(0, 3)]);
  });
  return <Choices korean={word.korean} answer={answer} options={options} onDone={onAnswer} />;
}

/** In between: the meaning, and the word's tiles to put in order. */
function Built({ word, lexicon, letters, onAnswer }: AskProps & { letters: boolean }) {
  // Only words that can be built are on this rung; see restoreLadder.
  const form = buildForm(word.korean) ?? word.korean;
  const cut = cutOf(form, letters);
  const taught = useTaught();
  // Dealt once, as soon as it is known which letters may be offered.
  const [tiles, setTiles] = useState<string[] | null>(null);
  if (!tiles) {
    if (taught.ready) setTiles(tilesFor(word, form, { cut, lexicon, letters: taught.letters ?? allKeys, shuffle }));
    return (
      <Stage>
        <Loading />
      </Stage>
    );
  }
  return (
    <Tiles
      prompt={word.english.join(", ")}
      korean={word.korean}
      form={form}
      cut={cut}
      tiles={tiles}
      onDone={onAnswer}
    />
  );
}
