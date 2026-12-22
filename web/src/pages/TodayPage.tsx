import type { ReactNode } from "react";
import { Link } from "react-router";

import {
  Dock,
  ErrorBox,
  Loading,
  mainButton,
  Page,
  quietButton,
  secondaryButton,
  Stage,
} from "../components/Page";
import { titleParts } from "../lesson";
import { useLessonPlaces, useUpNext } from "../study";
import { plan, whenDue } from "../today";

/**
 * The first screen: what this sitting holds, and one button that starts it.
 * What is next is worked out in lesson.ts, and how it is put in today.ts.
 */
export function TodayPage() {
  const { lessons, today, next, error } = useUpNext();
  const places = useLessonPlaces(next?.lesson.id ?? 0, !!next);

  if (error) {
    return (
      <Page title="">
        <ErrorBox error={error} title="Today couldn't be loaded" />
      </Page>
    );
  }
  if (!lessons || !today || next === undefined || (next && !places)) {
    return (
      <Page title="">
        <Loading />
      </Page>
    );
  }
  const lesson = next?.lesson ?? lessons.find((l) => l.id === today.lessonId) ?? lessons[0];
  if (!lesson) {
    return (
      <Page title="">
        <NoLessons />
      </Page>
    );
  }

  const sitting = plan(today, today.reviewed, next, next ? places?.get(next.spec.mode) : undefined);
  const { korean, english } = titleParts(lesson.title);
  const now = new Date();

  return (
    <Page title="">
      <Stage
        cue={
          <p className="text-base font-normal text-quiet">
            {now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}
          </p>
        }
      >
        {/* The lesson's own word for what it is about. Not one of the words due:
            that would be the answer to a question about to be asked. */}
        {korean && (
          <p
            lang="ko"
            // As large as the column has room for on one line.
            style={{ fontSize: `min(25vw, 8.5rem, (min(100vw, 38rem) - 3rem) / ${korean.length})` }}
            className="font-medium leading-tight tracking-tight"
          >
            {korean}
          </p>
        )}
        <h1 className="mt-6 text-2xl font-semibold leading-snug sm:text-3xl">
          {sitting ? `Lesson ${lesson.lessonNo}, ${english}` : "Done for today"}
        </h1>
        <p className="mt-2.5 max-w-[24em] text-balance text-lg">
          {!sitting
            ? `Every lesson is finished.${today.nextDue ? ` Words come back for review ${whenDue(today.nextDue, now)}.` : ""}`
            : today.lessonId === null && next
              ? `korLearn teaches you Korean, one short step at a time. First: ${next.spec.name}.`
              : sitting.holds}
        </p>
      </Stage>
      <Dock onPage>
        {sitting ? (
          <Link to={sitting.to} className={mainButton}>
            {sitting.resumes ? "Continue" : "Start"}
          </Link>
        ) : (
          <Link to="/practice" className={secondaryButton}>
            Practice weak spots
          </Link>
        )}
        <div className="flex flex-wrap justify-center gap-x-5 sm:gap-x-8">
          {sitting?.short && (
            <Link to="/review?short" className={quietButton}>
              Just 5 minutes
            </Link>
          )}
          <Link to="/lessons" className={quietButton}>
            Choose something else
          </Link>
        </div>
      </Dock>
    </Page>
  );
}

/** What a korLearn with nothing in it says. */
export function NoLessons(): ReactNode {
  return (
    <p className="text-quiet">
      No lessons yet. They appear here once they&rsquo;re added to korLearn&rsquo;s content folder
      and korLearn is restarted.
    </p>
  );
}
