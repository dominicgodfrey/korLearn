import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useParams } from "react-router";

import { isBlank, isReference, spokenPassage, spokenReference, wantsHangul, wantsWords } from "../answers";
import { api, DONT_KNOW, type Passage, type PassageQuestion, type Rubric } from "../api";
import { speak } from "../audio";
import { CHECK, CROSS, Icon } from "../components/Icon";
import { DontKnowButton, useKoreanField, type Field } from "../components/KoreanField";
import { Missed } from "../components/Missed";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { useSpeech } from "../speech";
import {
  Dock,
  isChapterId,
  mainButton,
  Mixed,
  quietButton,
  secondaryButtonTall,
  StepButton,
} from "../components/Page";
import { healthQuery, useHealth } from "../health";
import type { Asked } from "../missed";
import { stepName } from "../modules";
import type { Line } from "../place";
import { isSecondClick } from "../step";
import { useLine, usePickup, useStopwatch, type Pickup } from "../study";

interface Step {
  passage: Passage;
  question: PassageQuestion;
}

/** A question as the finish screen lists it: the model answer, over what was asked. */
const asked = ({ q, reference }: PassageQuestion): Asked => ({
  kind: "sentence",
  prompt: q,
  answer: [reference],
  payload: null,
  english: "",
});

const stepKey = (step: Step) => step.question.id;

export function ComprehensionPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["passages", chapterId],
    queryFn: () => api.passages(chapterId),
    enabled: isChapterId(chapterId),
  });

  const steps = useMemo<Step[]>(
    () =>
      (data ?? []).flatMap((passage) =>
        passage.questions.map((question) => ({ passage, question })),
      ),
    [data],
  );
  const pickup = usePickup<Line>({ mode: "comprehension", chapterId }, isChapterId(chapterId));

  return (
    <ModuleFrame
      wide
      chapterId={chapterId}
      loading={isPending || pickup.isPending}
      error={(data ? null : error) || pickup.error}
      empty={data && steps.length === 0 ? "This lesson has no passages yet." : undefined}
    >
      {steps.length > 0 && (
        <Run key={pickup.round} chapterId={chapterId} steps={steps} pickup={pickup} />
      )}
    </ModuleFrame>
  );
}

function Run({
  chapterId,
  steps: planned,
  pickup,
}: {
  chapterId: number;
  steps: Step[];
  pickup: Pickup<Line>;
}) {
  const run = useLine({ mode: "comprehension", chapterId }, pickup, planned, {
    keyOf: stepKey,
    extra: {},
    // A passage being read goes on for the next question about it.
    heardWith: (step) => step?.passage.id,
  });
  const { items: steps, index, error } = run;
  // The grader can be known down before anything is asked (health check) or
  // found down by the first answer it refuses. Either way the explanation is
  // given once, on the first question it affects, not on every one after.
  const health = useHealth();
  const qc = useQueryClient();
  // One failure may be the model still loading, so the next question asks again.
  // Two in a row and the rest of the run is marked by hand.
  const [failures, setFailures] = useState(0);
  const [noticeOn, setNoticeOn] = useState<number | null>(null);
  const graderOffline = !health.grader || failures >= 2;

  const watch = useStopwatch();

  const step = steps[index];
  // The passage is new on its first question, and to someone just back to it.
  const [openedAt] = useState(index);
  const newPassage = index === openedAt || steps[index - 1]?.passage.id !== step?.passage.id;
  const passageId = useId();

  function answered(
    question: PassageQuestion,
    correct: boolean,
    typed: string,
    rubric: Rubric | null,
  ) {
    run.answer({
      itemType: "passage_question",
      itemId: question.id,
      stage: "typed",
      correct,
      // The grader's verdict, before you overrode it. Self-graded answers have
      // no grader, so the two are the same and the override count stays honest.
      originalCorrect: rubric ? rubric.score >= 2 : correct,
      userAnswer: typed,
      elapsedMs: watch.elapsed(),
      rubric: rubric ? JSON.stringify(rubric) : undefined,
    });
    if (rubric) setFailures(0);
    watch.reset();
  }

  if (!step) {
    return (
      <>
        <ModuleHeader
          chapterId={chapterId}
          title={stepName("comprehension")}
          done={steps.length}
          total={steps.length}
        />
        <ModuleDone
          chapterId={chapterId}
          mode="comprehension"
          finish={run.finish}
          error={error}
          summary={
            <>
              <p>
                {run.right} of {steps.length} answers marked correct.
              </p>
              <Missed items={steps.filter((_, i) => run.marks[i] === false).map(({ question }) => asked(question))} />
            </>
          }
        />
      </>
    );
  }

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title={stepName("comprehension")}
        done={index}
        total={steps.length}
        error={error}
        pickedUp={run.pickedUp}
      />

      {/* Side by side where there is room, so the passage never has to be
          looked for. On a phone it is right above the question. */}
      <div className="flex grow flex-col lg:grid lg:grow-0 lg:grid-cols-[1.618fr_1fr] lg:gap-x-[5.5rem] lg:pt-6">
        <section aria-label="Passage" className="pb-8 lg:sticky lg:top-0 lg:max-h-dvh lg:self-start lg:overflow-y-auto">
          <SpeakButton
            key={step.passage.id}
            text={spokenPassage(step.passage.korean)}
            label="Listen"
            named
          />
          {/* pre-line: passages are written with line breaks, and they matter. */}
          <p
            id={passageId}
            lang="ko"
            className="mt-2 whitespace-pre-line text-[1.375rem] leading-[2] lg:text-2xl lg:leading-[2.1]"
          >
            {step.passage.korean}
          </p>
        </section>

        <Question
          key={step.question.id}
          question={step.question}
          newPassage={newPassage ? passageId : undefined}
          graderOffline={graderOffline}
          explainOffline={noticeOn === null || noticeOn === step.question.id}
          onUngraded={() => setNoticeOn((n) => n ?? step.question.id)}
          onFailed={() => {
            setFailures((n) => n + 1);
            // Gone for good, it is not worth another wait: the check says so.
            void qc.invalidateQueries({ queryKey: healthQuery.queryKey });
          }}
          onDone={(correct, typed, rubric) => answered(step.question, correct, typed, rubric)}
        />
      </div>
    </>
  );
}

function Question({
  question,
  newPassage,
  graderOffline,
  explainOffline,
  onUngraded,
  onFailed,
  onDone,
}: {
  question: PassageQuestion;
  /** Id of the passage, on the first question about it. */
  newPassage?: string;
  /** Skip the grader and go straight to marking your own answer. */
  graderOffline: boolean;
  /** Whether this question is the one that explains why. */
  explainOffline: boolean;
  /** Grading did not happen for this answer, for whatever reason. */
  onUngraded: () => void;
  /** The grader was asked, and gave no answer. */
  onFailed: () => void;
  onDone: (correct: boolean, typed: string, rubric: Rubric | null) => void;
}) {
  const [typed, setTyped] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [grading, setGrading] = useState(false);
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  // It was the model answer, so there was nothing to judge.
  const [exact, setExact] = useState(false);
  const speech = useSpeech();
  const sound = spokenReference(question.reference);
  const box = useRef<Field>(null);
  const outcome = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const questionId = useId();
  const answerId = useId();

  // A new passage is there to be read first, so the screen shows its start and
  // a screen reader reads it with the question.
  useEffect(() => {
    box.current?.focus({ preventScroll: newPassage !== undefined });
    if (newPassage !== undefined) window.scrollTo(0, 0);
  }, [newPassage]);

  const settled = submitted && !grading;
  const ungraded = settled && !gaveUp && !exact && rubric === null;

  const { field, keys, keysSwitch, touch } = useKoreanField({
    ref: box,
    value: typed,
    onChange: setTyped,
    korean: wantsHangul([question.reference]),
    readOnly: submitted,
    long: true,
    digits: /\d/.test(question.reference),
    reading: true,
    labelledBy: `${questionId} ${labelId}`,
    describedBy: newPassage,
    className: "written-long block min-h-[2lh] resize-none field-sizing-content scroll-mb-48 sm:text-xl!",
  });

  // On a phone the Dock may be over it.
  useEffect(() => {
    if (settled) outcome.current?.scrollIntoView({ block: "nearest" });
  }, [settled]);

  // Marking your own answer has no default — Enter should not pick one for
  // you — so focus lands on the feedback and Tab reaches the two choices.
  useEffect(() => {
    if (ungraded) outcome.current?.focus({ preventScroll: true });
  }, [ungraded]);

  async function submit() {
    // Read the field itself: with a Korean IME the last syllable may still be
    // composing, and state can be one keystroke behind.
    const answer = box.current?.value ?? typed;
    if (isBlank(answer) || submitted) return;
    setTyped(answer);
    setSubmitted(true);
    if (isReference(answer, question.reference)) {
      setExact(true);
      return;
    }
    if (graderOffline) {
      onUngraded();
      return;
    }
    setGrading(true);
    try {
      setRubric(await api.grade(question.id, answer));
    } catch {
      // A 503 here is the ordinary state with no model running. Falling back
      // to self-assessment keeps the session moving; refusing the answer
      // because a background service is absent would not. The server's error
      // text is for the log, never for the screen.
      onFailed();
      onUngraded();
    } finally {
      setGrading(false);
    }
  }

  /** Nothing to grade: straight to the model answer, as a miss. */
  function giveUp() {
    setSubmitted(true);
    setGaveUp(true);
    if (sound && speech.available) void speak(sound, { sidecar: speech.sidecar });
  }

  /** As in TypedAnswer: a held key never counts, nor does Enter with nothing typed. */
  function onKeyDown(e: KeyboardEvent<HTMLFormElement>) {
    if (e.key !== "Enter" || e.target !== box.current) return;
    if (e.repeat || isBlank(box.current?.value ?? "")) e.preventDefault();
  }

  return (
    <form
      onKeyDown={onKeyDown}
      onSubmit={(e) => {
        e.preventDefault();
        if (!submitted) void submit();
      }}
      className="arrive flex grow flex-col lg:grow-0"
    >
      <p id={questionId} className="text-xl font-medium leading-snug lg:text-[1.375rem]">
        <Mixed>{question.q}</Mixed>
      </p>
      <div className="mt-3">{field}</div>

      {/* What comes of it takes the place of the keys, so the buttons stay. */}
      <div className="pb-4 lg:min-h-[12.5rem] lg:pb-0">
        <p id={labelId} hidden={submitted} className="min-h-9 pt-2 text-sm text-quiet">
          {wantsWords(question.reference)
            ? "Write the words, with commas between them"
            : /[a-z]/i.test(question.q)
              ? "Answer the question"
              : "Answer in a full Korean sentence"}
        </p>
        {!touch && keys}

        <div ref={outcome} tabIndex={-1} className="scroll-mb-40 focus:outline-none">
          <div role="status">
            {grading && <p className="pt-3 text-quiet">Reading your answer…</p>}
            {rubric && <RubricNotes rubric={rubric} />}
            {exact && (
              <div className="pt-3">
                <Headline passed>{VERDICTS[3]!}</Headline>
              </div>
            )}
            {ungraded && (
              <p className="pt-3 text-sm text-quiet">
                {explainOffline
                  ? "Automatic grading is offline, so mark your own answer against the model answer. It counts if it means the same."
                  : "Mark your own answer against the model answer. It counts if it means the same."}
              </p>
            )}
          </div>
          {settled && (
            <div className="pt-3">
              <p className="text-sm text-quiet">Model answer</p>
              <div className="mt-0.5 flex items-start gap-1">
                <p id={answerId} className="py-2 text-xl font-medium">
                  <Mixed>{question.reference}</Mixed>
                </p>
                {sound && <SpeakButton text={sound} label="Play the model answer" />}
              </div>
            </div>
          )}
        </div>
      </div>

      <Dock>
        <div className="flex min-h-14 w-full justify-center">
          {!submitted ? (
            <button
              type="submit"
              disabled={isBlank(typed)}
              onClick={(e) => {
                if (isSecondClick(e)) e.preventDefault();
              }}
              className={mainButton}
            >
              Check
            </button>
          ) : gaveUp ? (
            <StepButton describedBy={answerId} onStep={() => onDone(false, DONT_KNOW, null)}>
              Continue
            </StepButton>
          ) : exact ? (
            <StepButton describedBy={answerId} onStep={() => onDone(true, typed, null)}>
              Continue
            </StepButton>
          ) : rubric ? (
            <StepButton onStep={() => onDone(rubric.score >= 2, typed, rubric)}>Continue</StepButton>
          ) : (
            ungraded && (
              // Two equal choices, so neither is styled as the one to press.
              <div className="grid w-full grid-cols-2 gap-2 sm:w-80">
                <button type="button" onClick={(e) => isSecondClick(e) || onDone(false, typed, null)} className={selfMark}>
                  I got it wrong
                </button>
                <button type="button" onClick={(e) => isSecondClick(e) || onDone(true, typed, null)} className={selfMark}>
                  I got it right
                </button>
              </div>
            )
          )}
        </div>
        <div className="flex min-h-11 flex-wrap justify-center gap-x-8">
          {!submitted && (
            <>
              <DontKnowButton onGiveUp={giveUp} />
              {keysSwitch}
            </>
          )}
          {settled && rubric && (
            // The grader has already decided. This is there to overrule it, and
            // the wording says so — a rubric you silently re-grade every time
            // is a rubric nobody trusts.
            <button
              type="button"
              onClick={() => onDone(!(rubric.score >= 2), typed, rubric)}
              className={quietButton}
            >
              {rubric.score >= 2 ? "Mark it wrong" : "I was right"}
            </button>
          )}
        </div>
        {touch && keys && <div className="-mx-[18px] w-[calc(100%+36px)] sm:mx-0 sm:w-full">{keys}</div>}
      </Dock>
    </form>
  );
}

const selfMark = `${secondaryButtonTall} px-2!`;

/** The grader's verdict: the headline, then what was wrong, then the fix. */
function RubricNotes({ rubric }: { rubric: Rubric }) {
  const passed = rubric.score >= 2;
  const issues = [...rubric.grammarIssues, ...rubric.vocabIssues];

  return (
    <div className="pt-3">
      <Headline passed={passed}>{VERDICTS[rubric.score] ?? "Graded"}</Headline>
      {/* Score 0 already says so in the headline. */}
      {!rubric.comprehension && rubric.score > 0 && <p>Doesn&rsquo;t answer the question</p>}
      {issues.length > 0 && (
        <ul className="mt-1">
          {issues.map((issue, i) => (
            <li key={i}>{issue}</li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-sm text-quiet">Corrected</p>
      <p lang="ko" className="mt-0.5 text-xl font-medium">
        {rubric.corrected}
      </p>
    </div>
  );
}

function Headline({ passed, children }: { passed: boolean; children: string }) {
  return (
    <p className={`flex items-start gap-1.5 font-medium ${passed ? "text-good" : "text-warn"}`}>
      <Icon d={passed ? CHECK : CROSS} className="mt-0.5" />
      {children}
    </p>
  );
}

/** Wording for each rung of the 0-3 scale, so a bare number never shows. */
const VERDICTS: Record<number, string> = {
  0: "That doesn’t answer the question",
  1: "Right idea, but the Korean needs work",
  2: "Correct, with small mistakes",
  3: "Correct",
};
