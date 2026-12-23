import { Link } from "react-router";

import type { Chapter } from "../api";
import { ErrorBox, Loading, Page } from "../components/Page";
import { isDone, stepsOf, titleParts } from "../lesson";
import { useUpNext } from "../study";
import { NoLessons } from "./TodayPage";

export function ChaptersPage() {
  const { lessons, lesson: current, error } = useUpNext();

  return (
    <Page title="Lessons">
      <h1 className="text-4xl font-semibold tracking-tight">Lessons</h1>
      <p className="mt-2 text-quiet">Each lesson builds on the ones before it.</p>

      {error ? (
        <div className="mt-6">
          <ErrorBox error={error} title="Lessons couldn’t be loaded" />
        </div>
      ) : current === undefined || !lessons ? (
        <div className="mt-6">
          <Loading what="lessons" />
        </div>
      ) : lessons.length === 0 ? (
        <div className="mt-6">
          <NoLessons />
        </div>
      ) : (
        byBook(lessons).map(([book, inBook]) => (
          <section key={book} className="mt-8">
            <h2 className="text-quiet">{book}</h2>
            <ul className="mt-2 border-t border-line">
              {inBook.map((lesson) => (
                <LessonRow
                  key={lesson.id}
                  lesson={lesson}
                  current={lesson.id === current?.id}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </Page>
  );
}

/** Every book counts from Lesson 1, so a number means little without its book. */
function byBook(lessons: Chapter[]): [string, Chapter[]][] {
  const books = [...new Set(lessons.map((l) => l.book))];
  return books.map((book) => [book, lessons.filter((l) => l.book === book)]);
}

function LessonRow({ lesson, current }: { lesson: Chapter; current: boolean }) {
  const { korean, english } = titleParts(lesson.title);
  const steps = stepsOf(lesson);
  const done = steps.filter((m) => isDone(lesson, m.mode)).length;
  const progress =
    done === 0 ? "" : done === steps.length ? "Done" : `${done} of ${steps.length} steps`;

  return (
    <li>
      <Link
        to={`/chapters/${lesson.id}`}
        className="group flex min-h-[4.5rem] items-center gap-3.5 border-b border-line py-2.5"
      >
        <span className="w-6 shrink-0 tabular-nums text-quiet">
          <span className="sr-only">Lesson </span>
          {lesson.lessonNo}
        </span>
        <span className="min-w-0 grow">
          {korean && (
            <span lang="ko" className="block text-xl font-medium leading-snug">
              {korean}
            </span>
          )}
          <span
            className={`block underline-offset-4 group-hover:underline ${korean ? "text-quiet" : "text-lg"}`}
          >
            {english}
          </span>
        </span>
        <span className="shrink-0 text-right text-sm leading-snug">
          {current && <span className="block font-semibold">Current lesson</span>}
          {progress && <span className="block text-quiet">{progress}</span>}
        </span>
      </Link>
    </li>
  );
}
