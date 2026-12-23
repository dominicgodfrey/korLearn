import type { ReactNode } from "react";
import { Link } from "react-router";

import type { Chapter, Today } from "../api";
import {
  Dock,
  ErrorBox,
  Loading,
  mainButton,
  Page,
  quietButton,
  secondaryButtonTall,
  Stage,
} from "../components/Page";
import { lessonName, soundLeft, titleParts, type Step } from "../lesson";
import type { Progress } from "../place";
import { useLessonPlaces, usePracticeSize, useUpNext } from "../study";
import { afterwards, enoughToday, plan, whenDue, whyNothingNext } from "../today";

/**
 * The first screen: what this sitting holds, and one button that starts it.
 * What is next is worked out in lesson.ts, and how it is put in today.ts.
 */
export function TodayPage() {
  const { lessons, today, voice, next, lesson: current, error } = useUpNext();
  const places = useLessonPlaces(next?.lesson.id ?? 0, !!next);
  const weakSpots = usePracticeSize(undefined, next === null);

  if (error) {
    return (
      <Page title="">
        <ErrorBox error={error} title="Today couldn’t be loaded" />
      </Page>
    );
  }
  if (!lessons || !today || current === undefined) {
    return (
      <Page title="">
        <Loading />
      </Page>
    );
  }
  const lesson = current ?? lessons.find((l) => l.id === today.lessonId) ?? lessons[0];
  if (!lesson) {
    return (
      <Page title="">
        <NoLessons />
      </Page>
    );
  }

  const { korean, english } = titleParts(lesson.title);
  const now = new Date();
  // Whether there is a voice can take a second to know, and with it what comes
  // next. The room is kept until then: no step is offered only to be swapped.
  const known = next !== undefined && (next === null ? weakSpots !== undefined : places !== undefined);
  const { heading, says, main, short } = known
    ? sittingOf(lessons, today, voice ?? true, next, next ? places?.get(next.spec.mode) : undefined, weakSpots !== 0, now)
    : {};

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
        <h1 className="mt-6 min-h-[1.375em] text-balance text-2xl font-semibold leading-snug sm:text-3xl">
          {known && (heading ?? `${lessonName(lesson)}: ${english}`)}
        </h1>
        <p className="mt-2.5 min-h-14 max-w-[24em] text-balance text-lg">{says}</p>
      </Stage>
      <Dock onPage>
        <div className="flex min-h-14 w-full justify-center">
          {main && (
            <Link to={main.to} className={main.quiet ? quietMain : mainButton}>
              {main.name}
            </Link>
          )}
        </div>
        <div className="flex flex-wrap justify-center gap-x-5 sm:gap-x-8">
          {short && (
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

/** As wide as the main button, for going on when nothing asks you to. */
const quietMain = `${secondaryButtonTall} w-full text-lg sm:w-80`;

/** What the screen says and offers, once what is next is known. */
function sittingOf(
  lessons: Chapter[],
  today: Today & { reviewed: Progress | undefined },
  voice: boolean,
  next: Step | null,
  begun: Progress | undefined,
  /** Whether practice has anything to go over. */
  weakSpots: boolean,
  now: Date,
): {
  /** Left out where the lesson is the heading. */
  heading?: string;
  says?: string;
  main?: { to: string; name: string; quiet?: boolean };
  short?: boolean;
} {
  const here = today.lessonId === null ? null : { lessonId: today.lessonId };
  const sitting = plan(today, today.reviewed, next, begun);
  if (!sitting) {
    const back = today.nextDue ? ` Your next review is ${whenDue(today.nextDue, now)}.` : "";
    return {
      heading: "Done for today",
      says: whyNothingNext(lessons, voice ? [] : soundLeft(lessons, here)) + back,
      main: weakSpots ? { to: "/practice", name: "Practice weak spots", quiet: true } : undefined,
    };
  }
  const name = sitting.resumes ? "Continue" : "Start";
  // What is due always comes first, so what is left once they are done is a step.
  const enough = sitting.review ? null : enoughToday(lessons, today.reviewedAt, voice, now);
  if (enough && next) {
    return {
      heading: "A good place to stop",
      says: `${enough} ${afterwards(next, today.lessonId, begun)}`,
      main: { to: sitting.to, name: "Keep going", quiet: true },
    };
  }
  return {
    says:
      here === null && next
        ? `korLearn teaches you Korean, one short step at a time. First: ${next.spec.name}.`
        : sitting.holds,
    main: { to: sitting.to, name },
    short: sitting.short,
  };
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
