import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { isBlank, spokenPassage, spokenText, wantsHangul } from "../answers";
import { api, DONT_KNOW, type Passage, type PassageQuestion, type Rubric } from "../api";
import { speak } from "../audio";
import { DontKnowButton, KoreanField, type Field } from "../components/KoreanField";
import {
  ModuleDone,
  ModuleFrame,
  ModuleHeader,
  SpeakButton,
  useSpeech,
} from "../components/Module";
import {
  eyebrow,
  isChapterId,
  primaryButton,
  secondaryButton,
  StepButton,
} from "../components/Page";
import { useHealth } from "../health";
import type { Line } from "../place";
import { langOf, useLine, usePickup, useStopwatch, type Pickup } from "../study";

interface Step {
  passage: Passage;
  question: PassageQuestion;
}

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
  });
  const { items: steps, index, error } = run;
  // The grader can be known down before anything is asked (health check) or
  // found down by the first answer it refuses. Either way the explanation is
  // given once, on the first question it affects, not on every one after.
  const health = useHealth();
  const [graderFailed, setGraderFailed] = useState(false);
  const [noticeOn, setNoticeOn] = useState<number | null>(null);
  const graderOffline = !health.grader || graderFailed;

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
    watch.reset();
  }

  if (!step) {
    return (
      <>
        <ModuleHeader
          chapterId={chapterId}
          title="Comprehension"
          done={steps.length}
          total={steps.length}
        />
        <ModuleDone
          chapterId={chapterId}
          mode="comprehension"
          finish={run.finish}
          error={error}
          summary={`${run.right} of ${steps.length} answers marked correct.`}
        />
      </>
    );
  }

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title="Comprehension"
        done={index}
        total={steps.length}
        error={error}
        pickedUp={run.pickedUp}
      />

      <div className="rounded-lg border border-stone-300 bg-white px-5 py-4 dark:border-stone-700 dark:bg-stone-900">
        <div className="flex items-center justify-between gap-2">
          <p className={eyebrow}>Passage</p>
          <SpeakButton text={spokenPassage(step.passage.korean)} label="Play passage" />
        </div>
        {/* pre-line: passages are written with line breaks, and they matter. */}
        <p id={passageId} lang="ko" className="mt-2 whitespace-pre-line text-xl leading-relaxed">
          {step.passage.korean}
        </p>
      </div>

      <Question
        key={step.question.id}
        question={step.question}
        newPassage={newPassage ? passageId : undefined}
        graderOffline={graderOffline}
        explainOffline={noticeOn === null || noticeOn === step.question.id}
        onUngraded={() => {
          setGraderFailed(true);
          setNoticeOn((n) => n ?? step.question.id);
        }}
        onDone={(correct, typed, rubric) => answered(step.question, correct, typed, rubric)}
      />
    </>
  );
}

/** The shortcut as this platform writes it. */
const SUBMIT_KEYS =
  typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? "⌘ Enter"
    : "Ctrl+Enter";

function Question({
  question,
  newPassage,
  graderOffline,
  explainOffline,
  onUngraded,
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
  onDone: (correct: boolean, typed: string, rubric: Rubric | null) => void;
}) {
  const [typed, setTyped] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [grading, setGrading] = useState(false);
  const [rubric, setRubric] = useState<Rubric | null>(null);
  const [gaveUp, setGaveUp] = useState(false);
  const speech = useSpeech();
  const box = useRef<Field>(null);
  const selfGrade = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const questionId = useId();
  const answerId = useId();

  // A new passage is there to be read first, so the screen shows its start and
  // a screen reader reads it with the question.
  useEffect(() => {
    box.current?.focus({ preventScroll: newPassage !== undefined });
    if (newPassage !== undefined) window.scrollTo(0, 0);
  }, [newPassage]);

  const ungraded = submitted && !gaveUp && !grading && rubric === null;

  // Marking your own answer has no default — Enter should not pick one for
  // you — so focus lands on the feedback and Tab reaches the two choices.
  useEffect(() => {
    if (ungraded) selfGrade.current?.focus();
  }, [ungraded]);

  async function submit() {
    // Read the field itself: with a Korean IME the last syllable may still be
    // composing, and state can be one keystroke behind.
    const answer = box.current?.value ?? typed;
    if (isBlank(answer) || submitted) return;
    setTyped(answer);
    setSubmitted(true);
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
      onUngraded();
    } finally {
      setGrading(false);
    }
  }

  /** Nothing to grade: straight to the model answer, as a miss. */
  function giveUp() {
    setSubmitted(true);
    setGaveUp(true);
    const sound = spokenText(question.reference);
    if (sound && speech.available) void speak(sound, { sidecar: speech.sidecar });
  }

  return (
    <div className="mt-6">
      <p id={labelId} className={eyebrow}>
        {/[a-z]/i.test(question.q) ? "Answer the question" : "Answer in a full Korean sentence"}
      </p>
      <p id={questionId} lang={langOf(question.q)} className="mt-2 text-xl">
        {question.q}
      </p>

      <KoreanField
        ref={box}
        value={typed}
        onChange={setTyped}
        onKeyDown={(e) => {
          // Ctrl/Cmd+Enter submits. Never mid-composition: that Enter belongs
          // to the IME, finishing the syllable being typed.
          if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          void submit();
        }}
        korean={wantsHangul([question.reference])}
        readOnly={submitted}
        labelledBy={`${labelId} ${questionId}`}
        describedBy={newPassage}
        reading={newPassage !== undefined}
        lines={2}
        className="text-lg"
        placeholder="한국어로 쓰세요"
      >
        {!submitted && (
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <button
              type="button"
              disabled={isBlank(typed)}
              onClick={() => void submit()}
              className={primaryButton}
            >
              Check my answer
            </button>
            <DontKnowButton onGiveUp={giveUp} />
            <span className="text-xs text-stone-500 pointer-coarse:hidden dark:text-stone-400">
              or <kbd className="font-sans">{SUBMIT_KEYS}</kbd>
            </span>
          </div>
        )}
      </KoreanField>

      <div role="status" className="mt-4">
        {grading && (
          <p className="text-sm text-stone-500 dark:text-stone-400">Reading your answer…</p>
        )}
        {rubric && <RubricCard rubric={rubric} />}
        {ungraded && (
          <p className="text-sm text-stone-600 dark:text-stone-300">
            {explainOffline
              ? "Automatic grading is offline, so mark your own answer against the model answer. Same meaning counts."
              : "Mark your own answer against the model answer. Same meaning counts."}
          </p>
        )}
      </div>

      {submitted && !grading && (
        <div ref={selfGrade} tabIndex={-1} className="focus:outline-none">
          <div className="mt-3 rounded-md border border-stone-300 bg-stone-100 px-4 py-3 dark:border-stone-700 dark:bg-stone-800">
            <p className="text-xs uppercase tracking-wide text-stone-600 dark:text-stone-400">
              Model answer
            </p>
            <p id={answerId} lang={langOf(question.reference)} className="mt-1 text-lg">
              {question.reference}
            </p>
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            {gaveUp ? (
              <StepButton describedBy={answerId} onStep={() => onDone(false, DONT_KNOW, null)}>
                Continue
              </StepButton>
            ) : rubric ? (
              // The grader has already decided. These buttons exist to
              // overrule it, and the wording says so — a rubric you silently
              // re-grade every time is a rubric nobody trusts.
              <>
                <StepButton onStep={() => onDone(rubric.score >= 2, typed, rubric)}>
                  Continue
                </StepButton>
                <button
                  type="button"
                  onClick={() => onDone(!(rubric.score >= 2), typed, rubric)}
                  className={secondaryButton}
                >
                  {rubric.score >= 2 ? "Mark it wrong" : "I was right"}
                </button>
              </>
            ) : (
              // Two equal choices, so neither is styled as the one to press.
              <>
                <button
                  type="button"
                  onClick={() => onDone(false, typed, null)}
                  className={secondaryButton}
                >
                  I got it wrong
                </button>
                <button
                  type="button"
                  onClick={() => onDone(true, typed, null)}
                  className={secondaryButton}
                >
                  I got it right
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The grader's verdict: the headline, then what was wrong, then the fix. */
function RubricCard({ rubric }: { rubric: Rubric }) {
  const passed = rubric.score >= 2;
  const issues = [...rubric.grammarIssues, ...rubric.vocabIssues];

  return (
    <div
      className={[
        "rounded-md border px-4 py-3",
        passed
          ? "border-green-600 bg-green-50 dark:border-green-700 dark:bg-green-950"
          : "border-amber-600 bg-amber-50 dark:border-amber-700 dark:bg-amber-950",
      ].join(" ")}
    >
      <p className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
        <span className={passed ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"}>
          <span aria-hidden="true">{passed ? "✓" : "✗"}</span> {VERDICTS[rubric.score] ?? "Graded"}
        </span>
        {/* Score 0 already says so in the headline. */}
        {!rubric.comprehension && rubric.score > 0 && (
          <span className="text-xs font-normal text-stone-600 dark:text-stone-400">
            Doesn&rsquo;t answer the question
          </span>
        )}
      </p>

      {issues.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm text-stone-600 dark:text-stone-300">
          {issues.map((issue, i) => (
            <li key={i}>
              <span aria-hidden="true">· </span>
              {issue}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-2 text-xs uppercase tracking-wide text-stone-600 dark:text-stone-400">
        Corrected
      </p>
      <p lang="ko" className="text-lg">
        {rubric.corrected}
      </p>
    </div>
  );
}

/** Wording for each rung of the 0-3 scale, so a bare number never shows. */
const VERDICTS: Record<number, string> = {
  0: "That doesn't answer the question",
  1: "Right idea, but the Korean needs work",
  2: "Correct, with small mistakes",
  3: "Correct",
};
