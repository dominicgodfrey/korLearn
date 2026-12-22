import { useEffect, useRef } from "react";

import type { CalendarDay } from "../api";

/** YYYY-MM-DD in local time, which is how the day cells are keyed. */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

/**
 * The first day a heatmap of this many weeks draws: the Sunday at or before
 * the window opens, so every column is a full week and the rows line up with
 * weekdays.
 */
export function heatmapStart(weeks: number, end = new Date()): Date {
  const start = new Date(end);
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - (weeks * 7 - 1));
  start.setDate(start.getDate() - start.getDay());
  return start;
}

/**
 * Contribution-style heatmap of practice days.
 *
 * Weeks run down each column, the way the familiar version does, so a streak
 * reads as a horizontal band. Empty days are drawn rather than skipped —
 * absence is the thing this chart is for.
 */
export function Heatmap({ days, weeks = 26 }: { days: CalendarDay[]; weeks?: number }) {
  const byDay = new Map(days.map((d) => [d.day, d]));

  const end = new Date();
  end.setHours(12, 0, 0, 0);
  const start = heatmapStart(weeks, end);

  // On a narrow screen the grid scrolls. Open on this week, not on the one
  // half a year ago.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollLeft = box.current.scrollWidth;
  }, []);

  const columns: Date[][] = [];
  for (const cursor = new Date(start); cursor <= end; ) {
    const column: Date[] = [];
    for (let i = 0; i < 7; i++) {
      column.push(new Date(cursor));
      // By the calendar, not by 24 hours: after the clocks change those part
      // ways, and today would count as the future until they change back.
      cursor.setDate(cursor.getDate() + 1);
    }
    columns.push(column);
  }

  const practiced = days.filter((d) => d.attempts > 0).length;
  const answers = days.reduce((n, d) => n + d.attempts, 0);
  const summary =
    practiced === 0
      ? `No practice in the last ${weeks} weeks.`
      : `Practiced on ${practiced} ${practiced === 1 ? "day" : "days"} in the last ${weeks} weeks, ${answers} ${answers === 1 ? "answer" : "answers"} in all.`;

  return (
    <div ref={box} className="overflow-x-auto">
      {/* One picture with one description: two hundred cells read one by
          one would say nothing a sentence does not. */}
      <div role="img" aria-label={summary} className="flex w-max gap-[3px]">
        {columns.map((column, ci) => (
          <div key={ci} aria-hidden="true" className="flex flex-col gap-[3px]">
            {column.map((date) => {
              const key = isoDay(date);
              const day = byDay.get(key);
              const future = date > end;
              return (
                <div
                  key={key}
                  title={
                    future
                      ? undefined
                      : day
                        ? `${key}: ${day.attempts} ${day.attempts === 1 ? "answer" : "answers"}, ${Math.round(day.accuracy * 100)}% first try`
                        : `${key}: no practice`
                  }
                  className={[
                    "h-[11px] w-[11px] rounded-[2px]",
                    future ? "invisible" : level(day?.attempts ?? 0),
                  ].join(" ")}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Four buckets. Exact counts live in the tooltip; the grid shows shape. */
function level(attempts: number): string {
  if (attempts === 0) return "bg-bar";
  if (attempts < 10) return "bg-edge";
  if (attempts < 30) return "bg-edge";
  if (attempts < 60) return "bg-quiet";
  return "bg-ink";
}

/** A 0–1 figure as a percentage, or an em dash when there is nothing yet. */
export function pct(value: number | null | undefined): string {
  return value == null ? "—" : `${Math.round(value * 100)}%`;
}
