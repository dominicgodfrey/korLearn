import { useQueries } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Link } from "react-router";

import { api, type CalendarDay, type WeakItem } from "../api";
import { Heatmap, heatmapStart, isoDay, pct } from "../components/Charts";
import { ErrorBox, Loading, Mixed, Page } from "../components/Page";
import { hasHangul } from "../study";

const WEEKS = 26;

export function DashboardPage() {
  // From the first square the heatmap draws, so no square claims "no practice"
  // for a day that was never asked about.
  const from = isoDay(heatmapStart(WEEKS));

  const [grades, calendar, weak, grammar] = useQueries({
    queries: [
      { queryKey: ["grades"], queryFn: api.chapterGrades },
      { queryKey: ["calendar", from], queryFn: () => api.calendar(from) },
      { queryKey: ["weak"], queryFn: () => api.weakItems(10) },
      { queryKey: ["weakGrammar"], queryFn: () => api.weakGrammar(10) },
    ],
  });

  const error = grades.error ?? calendar.error ?? weak.error ?? grammar.error;

  // Only items with at least one miss are trouble. The server filters too;
  // this keeps a perfect item off the list if it ever sends one.
  const trouble = weak.data?.filter((w) => w.accuracy < 1);

  // A fresh database: say where to start instead of leaving a wall of zeros
  // to explain itself.
  const first = grades.data?.[0];
  // Practice rounds and unfinished runs close no chapter session but are on the
  // calendar, so both have to be empty.
  const fresh =
    grades.data !== undefined &&
    calendar.data?.length === 0 &&
    grades.data.every((g) => g.sessions === 0);

  return (
    <Page title="Progress">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Progress</h1>
      <p className="mb-6 text-sm text-quiet">
        Everything here is first-try accuracy, derived from your answer history. Re-drilling
        an item inside a session never changes it.
      </p>

      {error && <ErrorBox error={error} title="Progress couldn't be loaded" />}
      {grades.isPending && <Loading what="progress" />}

      {fresh && first && (
        <p className="mb-6 rounded-lg border border-line bg-paper px-4 py-3 text-sm text-quiet">
          Nothing studied yet. Start with{" "}
          <Link
            to={`/chapters/${first.chapterId}`}
            className="font-medium text-ink underline decoration-bar underline-offset-4 hover:decoration-ink"
          >
            {first.title}
          </Link>{" "}
          and your progress will show up here.
        </p>
      )}

      {calendar.data && <Totals days={calendar.data} />}

      {grades.data && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-quiet">
            Lessons
          </h2>
          {grades.data.length === 0 ? (
            <Empty>No lessons yet.</Empty>
          ) : (
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs uppercase tracking-wide text-quiet">
                  <th className="py-2 pr-4 font-medium">Lesson</th>
                  <th className="py-2 pr-4 text-right font-medium">Sessions</th>
                  <th className="py-2 pr-4 text-right font-medium">Average</th>
                  <th className="py-2 text-right font-medium">Best</th>
                </tr>
              </thead>
              <tbody>
                {grades.data.map((g, i) => (
                  <tr
                    key={g.chapterId}
                    className="border-b border-line last:border-0"
                  >
                    <td className="py-2 pr-4">
                      <Link to={`/chapters/${g.chapterId}`} className="hover:underline">
                        <span className="mr-2 text-xs tabular-nums text-quiet">
                          {String(i + 1).padStart(2, "0")}
                        </span>
                        <Mixed>{g.title}</Mixed>
                      </Link>
                    </td>
                    <td className="py-2 pr-4 text-right tabular-nums text-quiet">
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
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-quiet">
            Last {WEEKS} weeks
          </h2>
          <Heatmap days={calendar.data} weeks={WEEKS} />
          <p className="mt-2 text-xs text-quiet">
            Each square is a day. Darker squares mean more answers that day.
          </p>
        </section>
      )}

      {trouble && (
        <section className="mt-8">
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-quiet">
            Trouble spots
          </h2>
          {trouble.length === 0 ? (
            <Empty>
              {fresh
                ? "Nothing yet. This fills in once you have answered a few things."
                : "Nothing missed so far."}
            </Empty>
          ) : (
            <ul className="space-y-1 text-sm">
              {trouble.map((w) => (
                <li
                  key={`${w.itemType}-${w.itemId}`}
                  className="flex flex-wrap items-baseline gap-x-3 border-b border-line py-1.5 last:border-0"
                >
                  <span lang={hasHangul(w.label) ? "ko" : undefined} className="text-base">
                    {w.label}
                  </span>
                  <span className="text-xs text-quiet">{kind(w)}</span>
                  <span className="ml-auto shrink-0 tabular-nums text-quiet">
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
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-quiet">
            Grammar points
          </h2>
          <ul className="space-y-1 text-sm">
            {grammar.data.map((p) => (
              <li
                key={p.grammarPointId}
                className="flex items-baseline gap-3 border-b border-line py-1.5 last:border-0"
              >
                <span lang={hasHangul(p.title) ? "ko" : undefined} className="text-base">
                  {p.title}
                </span>
                <span className="ml-auto shrink-0 tabular-nums text-quiet">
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
  const sessions = days.reduce((n, d) => n + d.newSessions, 0);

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
    <div className="rounded-lg border border-line bg-paper px-4 py-3">
      <dt className="text-xs uppercase tracking-wide text-quiet">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="text-sm text-quiet">{children}</p>;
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
