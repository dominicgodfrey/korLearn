import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { api } from "../api";
import { NextUp } from "../components/NextUp";
import { DocTitle, ErrorBox, Loading, Mixed, Page } from "../components/Page";

export function ChaptersPage() {
  const { data, isPending, error } = useQuery({
    queryKey: ["chapters"],
    queryFn: api.chapters,
  });

  return (
    <Page>
      <DocTitle page="Lessons" />
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Lessons</h1>
      <p className="mb-6 text-sm text-stone-500 dark:text-stone-400">
        In curriculum order. Each lesson assumes everything before it.
      </p>

      <NextUp />

      {isPending && <Loading what="lessons" />}
      {error && <ErrorBox error={error} title="Lessons couldn't be loaded" />}

      {data?.length === 0 && (
        <p className="text-sm text-stone-500 dark:text-stone-400">
          No lessons yet. They appear here once they&rsquo;re added to korLearn&rsquo;s
          content folder and korLearn is restarted.
        </p>
      )}

      <ul className="space-y-2">
        {data?.map((c, i) => (
          <li key={c.id}>
            <Link
              to={`/chapters/${c.id}`}
              className="flex items-baseline justify-between gap-4 rounded-lg border border-stone-200 bg-white px-4 py-3 transition-colors hover:border-stone-400 dark:border-stone-800 dark:bg-stone-900 dark:hover:border-stone-600"
            >
              <span className="min-w-0">
                <span className="mr-2 text-xs tabular-nums text-stone-500 dark:text-stone-400">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <span className="font-medium">
                  <Mixed>{c.title}</Mixed>
                </span>
                <span className="ml-2 text-sm text-stone-500 dark:text-stone-400">
                  {c.book} · Lesson {c.lessonNo}
                </span>
              </span>
              <span className="shrink-0 text-sm text-stone-500 dark:text-stone-400">
                {c.vocabCount} {c.vocabCount === 1 ? "word" : "words"}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Page>
  );
}
