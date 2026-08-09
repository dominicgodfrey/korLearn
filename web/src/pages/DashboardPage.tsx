import { useQueries } from "@tanstack/react-query";
import { Link } from "react-router";

import { api, type CalendarDay, type WeakItem } from "../api";
import { Heatmap, isoDay, pct } from "../components/Charts";
import { ErrorBox, Loading, Page } from "../components/Page";

const WEEKS = 26;

export function DashboardPage() {
  const from = isoDay(new Date(Date.now() - WEEKS * 7 * 24 * 60 * 60 * 1000));

  const [grades, calendar, weak, grammar] = useQueries({
    queries: [
      { queryKey: ["grades"], queryFn: api.chapterGrades },
      { queryKey: ["calendar", from], queryFn: () => api.calendar(from) },
      { queryKey: ["weak"], queryFn: () => api.weakItems(10) },
      { queryKey: ["weakGrammar"], queryFn: () => api.weakGrammar(10) },
    ],
  });

  const error = grades.error ?? calendar.error ?? weak.error ?? grammar.error;

  return (
    <Page>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Progress</h1>
      <p className="mb-6 text-sm text-stone-500">
        Everything here is first-try accuracy, derived from your answer history. Re-drilling
        an item inside a session never changes it.
      </p>

      {error && <ErrorBox error={error} />}
      {grades.isPending && <Loading what="progress" />}

      {calendar.data && <Totals days={calendar.data} />}

      {grades.data && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
            Chapters
          </h2>
          {grades.data.length === 0 ? (
            <Empty>No chapters loaded.</Empty>
          ) : (
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-stone-300 text-xs uppercase tracking-wide text-stone-500 dark:border-stone-700">
                  <th className="py-2 pr-4 font-medium">Chapter</th>
                  <th className="py-2 pr-4 text-right font-medium">Sessions</th>
                  <th className="py-2 pr-4 text-right font-medium">Average</th>
                  <th className="py-2 text-right font-medium">Best</th>
                </tr>
              </thead>
              <tbody>
                {grades.data.map((g) => (
                  <tr
                    key={g.chapterId}
                    className="border-b border-stone-200 last:border-0 dark:border-stone-800"
                  >
                    <td className="py-2 pr-4">
                      <Link to={`/chapters/${g.chapterId}`} className="hover:underline">
                        <span className="mr-2 text-xs tabular-nums text-stone-400">
                          {String(g.position).padStart(2, "0")}
                        </span>
                        {g.title}
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-stone-500">
                      {g.sessions}
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums">{pct(g.averageScore)}</td>
                    <td className="py-2 text-right tabular-nums">{pct(g.bestScore)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}

      {calendar.data && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
            Last {WEEKS} weeks
          </h2>
          <Heatmap days={calendar.data} weeks={WEEKS} />
          <p className="mt-2 text-xs text-stone-500">
            Darker is more answers. Hover a day for the count and its accuracy.
          </p>
        </section>
      )}

      {weak.data && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
            Trouble spots
          </h2>
          {weak.data.length === 0 ? (
            <Empty>Nothing yet — this fills in once you have answered a few things.</Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {weak.data.map((w) => (
                <li
                  key={`${w.itemType}-${w.itemId}`}
                  className="flex items-baseline gap-3 border-b border-stone-200 py-1.5 last:border-0 dark:border-stone-800"
                >
                  <span className={w.itemType === "exercise" ? "" : "font-korean text-base"}>
                    {w.label}
                  </span>
                  <span className="text-xs text-stone-400">{kind(w)}</span>
                  <span className="ml-auto shrink-0 tabular-nums text-stone-500">
                    {w.correct}/{w.attempts} · {pct(w.accuracy)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {grammar.data && grammar.data.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-stone-500">
            Grammar points
          </h2>
          <ul className="space-y-1 text-sm">
            {grammar.data.map((p) => (
              <li
                key={p.grammarPointId}
                className="flex items-baseline gap-3 border-b border-stone-200 py-1.5 last:border-0 dark:border-stone-800"
              >
                <span className="font-korean text-base">{p.title}</span>
                <span className="ml-auto shrink-0 tabular-nums text-stone-500">
                  {p.correct}/{p.attempts} · {pct(p.accuracy)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}

/** The three numbers worth reading before anything else. */
function Totals({ days }: { days: CalendarDay[] }) {
  const attempts = days.reduce((n, d) => n + d.attempts, 0);
  const items = days.reduce((n, d) => n + d.items, 0);
  const correct = days.reduce((n, d) => n + d.correct, 0);
  const sessions = days.reduce((n, d) => n + d.sessions, 0);

  return (
    <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      <Stat label="Days practiced" value={String(days.length)} />
      <Stat label="Sessions" value={String(sessions)} />
      <Stat label="Answers" value={String(attempts)} />
      <Stat label="First try" value={items === 0 ? "—" : pct(correct / items)} />
    </dl>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-stone-200 bg-white px-4 py-3 dark:border-stone-800 dark:bg-stone-900">
      <dt className="text-xs uppercase tracking-wide text-stone-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="text-sm text-stone-500">{children}</p>;
}

function kind(w: WeakItem): string {
  switch (w.itemType) {
    case "vocab":
      return "word";
    case "exercise":
      return "exercise";
    case "passage_question":
      return "question";
  }
}
