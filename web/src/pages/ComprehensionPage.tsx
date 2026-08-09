import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { api, type Passage, type PassageQuestion, type Rubric } from "../api";
import { ModuleDone, ModuleFrame, ModuleHeader, SpeakButton } from "../components/Module";
import { useSession, useStopwatch } from "../study";

interface Step {
  passage: Passage;
  question: PassageQuestion;
  /** True on the first question of a passage, which is when to show the text. */
  first: boolean;
}

export function ComprehensionPage() {
  const chapterId = Number(useParams().id);
  const { data, isPending, error } = useQuery({
    queryKey: ["passages", chapterId],
    queryFn: () => api.passages(chapterId),
    enabled: Number.isFinite(chapterId),
  });

  const steps = useMemo<Step[]>(
    () =>
      (data ?? []).flatMap((passage) =>
        passage.questions.map((question, i) => ({ passage, question, first: i === 0 })),
      ),
    [data],
  );

  return (
    <ModuleFrame
      loading={isPending}
      error={error}
      empty={data && steps.length === 0 ? "This chapter has no passages." : undefined}
    >
      {steps.length > 0 && <Run chapterId={chapterId} steps={steps} />}
    </ModuleFrame>
  );
}

function Run({ chapterId, steps }: { chapterId: number; steps: Step[] }) {
  const [index, setIndex] = useState(0);
  const [right, setRight] = useState(0);

  const { record, finish, error } = useSession(chapterId, "comprehension");
  const watch = useStopwatch();

  const step = steps[index];

  function answered(
    question: PassageQuestion,
    correct: boolean,
    typed: string,
    rubric: Rubric | null,
  ) {
    void record({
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
    if (correct) setRight((n) => n + 1);
    setIndex((i) => i + 1);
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
          finish={finish}
          error={error}
          summary={`You marked ${right} of ${steps.length} answers correct.`}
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
      />

      <div className="rounded-lg border border-stone-300 bg-white px-5 py-4 dark:border-stone-700 dark:bg-stone-900">
        <p className="text-xs uppercase tracking-wide text-stone-500">Passage</p>
        <p className="font-korean mt-2 text-xl leading-relaxed">
          {step.passage.korean} <SpeakButton text={step.passage.korean} />
        </p>
      </div>

      <Question
        key={step.question.id}
        question={step.question}
        onDone={(correct, typed, rubric) => answered(step.question, correct, typed, rubric)}
      />
    </>
  );
}

function Question({
  question,
  onDone,
}: {
  question: PassageQuestion;
  onDone: (correct: boolean, typed: string, rubric: Rubric | null) => void;
}) {
  const [typed, setTyped] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [grading, setGrading] = useState(false);
  const [rubric, setRubric] = useState<Rubric | null>(null);
  // Why grading did not happen. Shown once, quietly: a missing local model is
  // a setup fact, not a mistake the learner made mid-answer.
  const [ungraded, setUngraded] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => box.current?.focus(), []);

  async function submit() {
    setSubmitted(true);
    setGrading(true);
    try {
      setRubric(await api.grade(question.id, typed));
    } catch (e) {
      // A 503 here is the ordinary state with no model running. Falling back
      // to self-assessment keeps the session moving; refusing the answer
      // because a background service is absent would not.
      setUngraded(e instanceof Error ? e.message : String(e));
    } finally {
      setGrading(false);
    }
  }

  return (
    <div className="mt-6">
      <p className="text-xs uppercase tracking-wide text-stone-500">
        Answer in a full Korean sentence
      </p>
      <p className="font-korean mt-2 text-xl">{question.q}</p>

      <textarea
        ref={box}
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        disabled={submitted}
        lang="ko"
        rows={2}
        className="font-korean mt-4 w-full resize-y rounded-md border border-stone-300 bg-white px-4 py-3 text-lg outline-none focus:border-stone-500 disabled:opacity-70 dark:border-stone-700 dark:bg-stone-900"
        placeholder="한국어로 쓰세요"
      />

      {!submitted && (
        <button
          type="button"
          disabled={typed.trim() === ""}
          onClick={() => void submit()}
          className="mt-4 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-40 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
        >
          Check my answer
        </button>
      )}

      {grading && (
        <p className="mt-4 text-sm text-stone-500">Reading your answer…</p>
      )}

      {submitted && !grading && (
        <div className="mt-4">
          {rubric && <RubricCard rubric={rubric} />}

          <div className="mt-3 rounded-md border border-stone-300 bg-stone-100 px-4 py-3 dark:border-stone-700 dark:bg-stone-800">
            <p className="text-xs uppercase tracking-wide text-stone-500">Model answer</p>
            <p className="font-korean mt-1 text-lg">{question.reference}</p>
          </div>

          {ungraded && (
            <p className="mt-3 text-sm text-stone-500">
              Not graded — {ungraded}. Compare yours against the model answer and mark it
              yourself.
            </p>
          )}

          <div className="mt-3 flex gap-2">
            {rubric ? (
              // The grader has already decided. These buttons exist to
              // overrule it, and the wording says so — a rubric you silently
              // re-grade every time is a rubric nobody trusts.
              <>
                <button
                  type="button"
                  onClick={() => onDone(rubric.score >= 2, typed, rubric)}
                  className="rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
                >
                  Continue
                </button>
                <button
                  type="button"
                  onClick={() => onDone(!(rubric.score >= 2), typed, rubric)}
                  className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
                >
                  {rubric.score >= 2 ? "Mark it wrong" : "I was right"}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onDone(false, typed, null)}
                  className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
                >
                  Got it wrong
                </button>
                <button
                  type="button"
                  onClick={() => onDone(true, typed, null)}
                  className="rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
                >
                  Got it right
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
      <p className="flex items-baseline gap-2 text-sm font-medium">
        <span className={passed ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"}>
          {passed ? "✓" : "✗"} {VERDICTS[rubric.score] ?? "Graded"}
        </span>
        {!rubric.comprehension && (
          <span className="text-xs font-normal text-stone-500">
            didn&rsquo;t answer the question
          </span>
        )}
      </p>

      {issues.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-sm text-stone-600 dark:text-stone-300">
          {issues.map((issue, i) => (
            <li key={i}>· {issue}</li>
          ))}
        </ul>
      )}

      <p className="mt-2 text-sm">
        <span className="text-xs uppercase tracking-wide text-stone-500">Corrected</span>
        <br />
        <span className="font-korean text-lg">{rubric.corrected}</span>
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
