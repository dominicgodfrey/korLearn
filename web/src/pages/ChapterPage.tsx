import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router";

import { api, isNotFound, type ChapterDetail, type ModuleProgress } from "../api";
import { Figure } from "../components/Figure";
import { GoOverFirst } from "../components/GoOverFirst";
import { CHECK, DOWN, Icon, RIGHT } from "../components/Icon";
import { useSpeech } from "../speech";
import {
  Dock,
  ErrorBox,
  isChapterId,
  Loading,
  mainButton,
  Mixed,
  NotFound,
  Page,
} from "../components/Page";
import { canRun, introParts, lessonName, nextStep, stepPath, stepsOf, titleParts } from "../lesson";
import { extrasFor, type ModuleSpec } from "../modules";
import type { Progress } from "../place";
import { isSecondClick } from "../step";
import { useLessonPlaces, useUpNext } from "../study";
export function ChapterPage() {
  const id = Number(useParams().id);
  const valid = isChapterId(id);
  const chapter = useQuery({
    queryKey: ["chapter", id],
    queryFn: () => api.chapter(id),
    enabled: valid,
  });

  // An id that is not a number never reaches the server, so it has to be
  // caught here or it would sit on "Loading lesson…" forever.
  if (!valid || isNotFound(chapter.error)) {
    return (
      <Page>
        <NotFound what="lesson" />
      </Page>
    );
  }
  if (chapter.isPending) {
    return (
      <Page title="">
        <Loading what="lesson" />
      </Page>
    );
  }
  if (!chapter.data) {
    return (
      <Page title="Something went wrong">
        <ErrorBox error={chapter.error} title="This lesson couldn’t be loaded" />
      </Page>
    );
  }
  return <Lesson lesson={chapter.data} />;
}

function Lesson({ lesson }: { lesson: ChapterDetail }) {
  const places = useLessonPlaces(lesson.id, true);
  const speech = useSpeech();
  const { korean, english } = titleParts(lesson.title);
  const { first, rest } = introParts(lesson.intro);
  // With every step done, on to the lesson after.
  const { next, voice } = useUpNext({ lessonId: lesson.id });
  // Undefined while it hangs on a voice that is not known of yet, null when done.
  const { step: left } = nextStep([lesson], null, voice);
  const begun = left && places?.get(left.spec.mode);

  return (
    <Page title={english}>
      <p className="text-quiet">
        {lesson.book}, Lesson {lesson.lessonNo}
      </p>
      <h1 className="mt-1 font-semibold leading-tight tracking-tight">
        {korean && (
          <span lang="ko" className="block text-4xl leading-tight">
            {korean}
          </span>
        )}
        <span className={`block ${korean ? "mt-0.5 text-2xl" : "text-4xl"}`}>{english}</span>
      </h1>
      {first && (
        <p className="mt-3">
          <Mixed>{first}</Mixed>
        </p>
      )}
      {left && <GoOverFirst chapterId={lesson.id} />}

      <ol className="mt-6 border-t border-line">
        {stepsOf(lesson).map((m, i) => (
          <StepRow
            key={m.mode}
            number={i + 1}
            spec={m}
            to={stepPath({ lesson, spec: m })}
            progress={lesson.progress.find((p) => p.mode === m.mode)}
            left={places?.get(m.mode)}
            next={m.mode === left?.spec.mode}
            silent={!canRun(m, voice ?? true)}
          />
        ))}
      </ol>

      {/* Kept waiting for the place, so it never says Start and then Continue.
          With nothing left here or after, there is nothing to press. */}
      {(left !== null || next !== null) && (
        <Dock onPage>
          <div className="flex min-h-14 w-full sm:justify-start">
            {left && places && (
              <Link to={stepPath(left)} className={mainButton}>
                {begun ? "Continue" : "Start"}
              </Link>
            )}
            {left === null && next && (
              <Link to={`/chapters/${next.lesson.id}`} className={mainButton}>
                Next: {lessonName(next.lesson)}
              </Link>
            )}
          </div>
        </Dock>
      )}

      <div className="sm:mt-6">
        {rest && (
          <Fold title="About this lesson">
            <p className="leading-relaxed">
              <Mixed>{rest}</Mixed>
            </p>
          </Fold>
        )}
        {lesson.figures.map((f) => (
          <Fold key={f.id} title={<Mixed>{f.title}</Mixed>}>
            <Figure figure={f} />
            {speech.known && speech.available && (
              <p className="mt-3 text-sm text-quiet">Tap any Korean to hear it.</p>
            )}
          </Fold>
        ))}
        {lesson.counts.vocab > 0 && (
          <Link to={`/chapters/${lesson.id}/words`} className={foldRow}>
            Word list
            <span className="ml-auto text-sm text-quiet">
              {lesson.counts.vocab} {lesson.counts.vocab === 1 ? "word" : "words"}
            </span>
            <Icon d={RIGHT} className="text-quiet" />
          </Link>
        )}
        {extrasFor(lesson.counts).map((m) => {
          const left = places?.get(m.mode);
          return (
            <Link key={m.mode} to={stepPath({ lesson, spec: m })} className={foldRow}>
              {m.name}
              <span className="ml-auto text-sm text-quiet">{left && continues(left)}</span>
              <Icon d={RIGHT} className="text-quiet" />
            </Link>
          );
        })}
      </div>
    </Page>
  );
}

const foldRow =
  "flex min-h-[3.25rem] cursor-pointer items-center gap-3 border-b border-line underline-offset-4 hover:underline";

/** Something to look up, out of the way until it is wanted. */
function Fold({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <details className="group">
      <summary className={`${foldRow} list-none [&::-webkit-details-marker]:hidden`}>
        <span className="grow">{title}</span>
        <Icon d={DOWN} className="text-quiet transition-transform duration-100 group-open:rotate-180" />
      </summary>
      <div className="border-b border-line py-4">{children}</div>
    </details>
  );
}

function StepRow({
  number,
  spec,
  to,
  progress,
  left,
  next,
  silent,
}: {
  number: number;
  spec: ModuleSpec;
  to: string;
  progress: ModuleProgress | undefined;
  /** How far a run was left, when opening the step picks it up. */
  left: Progress | undefined;
  next: boolean;
  /** It is all sound, and nothing here speaks Korean. */
  silent: boolean;
}) {
  const done = (progress?.sessions ?? 0) > 0;
  return (
    <li>
      <Link
        to={to}
        // This can land under the pointer that double-clicked the way here.
        onClick={(e) => isSecondClick(e) && e.preventDefault()}
        className="group flex min-h-[3.75rem] items-center gap-3.5 border-b border-line py-2 text-lg"
      >
        <span className="flex w-6 shrink-0 justify-center tabular-nums text-quiet">
          {done ? <Icon d={CHECK} size={22} className="text-ink" /> : number}
        </span>
        {/* Side by side, or one under the other where a phone has no room. */}
        <span className="flex grow flex-wrap items-baseline justify-between gap-x-4">
          <span className={`underline-offset-4 group-hover:underline ${next ? "font-semibold" : ""}`}>
            {spec.name}
          </span>
          <span className={`text-sm ${next || left ? "" : "text-quiet"}`}>
            {silent && !done
              ? "Needs a Korean voice"
              : left
                ? continues(left)
                : done
                  ? result(progress?.bestScore ?? null)
                  : next && "Next"}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** Learn counts only words typed right, so its first pass is at 0. */
const continues = ({ done, total }: Progress) =>
  done > 0 ? `Continue, ${done} of ${total}` : "Continue";

/**
 * How a finished step went, at its best. Only a run with nothing missed reads
 * as all right: the score is an average of fractions, so it is not compared with
 * exactly 1, and 99.6% is not rounded up to 100. A step finished without
 * answering anything has no score, and "0%" would be a lie about a blank run.
 */
function result(best: number | null): string {
  if (best === null) return "Done";
  if (best >= 0.9995) return "Done, all right on the first try";
  return `Done, ${Math.min(Math.round(best * 100), 99)}% right on the first try`;
}
