import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router";

import { api, type Passage, type PassageQuestion } from "../api";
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

  function answered(question: PassageQuestion, correct: boolean, typed: string) {
    void record({
      itemType: "passage_question",
      itemId: question.id,
      stage: "typed",
      correct,
      // Self-assessment is the grader for now, so the two verdicts are the
      // same. When the LLM grades, originalCorrect becomes its verdict and
      // correct becomes yours.
      originalCorrect: correct,
      userAnswer: typed,
      elapsedMs: watch.elapsed(),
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
        onDone={(correct, typed) => answered(step.question, correct, typed)}
      />
    </>
  );
}

function Question({
  question,
  onDone,
}: {
  question: PassageQuestion;
  onDone: (correct: boolean, typed: string) => void;
}) {
  const [typed, setTyped] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => box.current?.focus(), []);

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

      {!submitted ? (
        <button
          type="button"
          disabled={typed.trim() === ""}
          onClick={() => setSubmitted(true)}
          className="mt-4 rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 disabled:opacity-40 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
        >
          Show the model answer
        </button>
      ) : (
        <div className="mt-4">
          <div className="rounded-md border border-stone-300 bg-stone-100 px-4 py-3 dark:border-stone-700 dark:bg-stone-800">
            <p className="text-xs uppercase tracking-wide text-stone-500">Model answer</p>
            <p className="font-korean mt-1 text-lg">{question.reference}</p>
          </div>

          {/* Honest about what this is. The rubric grader — grammar, spelling,
              a corrected sentence — needs the local LLM, which is not wired up
              yet, so the judgement is yours and the app says so rather than
              implying it checked. */}
          <p className="mt-3 text-sm text-stone-500">
            Compare yours against it. Grading is your own call for now — the
            grammar-and-spelling grader arrives with the local model.
          </p>

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => onDone(false, typed)}
              className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
            >
              Got it wrong
            </button>
            <button
              type="button"
              onClick={() => onDone(true, typed)}
              className="rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
            >
              Got it right
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
