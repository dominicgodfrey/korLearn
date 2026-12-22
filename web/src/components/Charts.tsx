import type { CalendarDay } from "../api";

/** YYYY-MM-DD in local time, which is how the day cells are keyed. */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

/** The first day a calendar of this many weeks shows: a Sunday, so rows are weeks. */
export function calendarStart(weeks: number, today = new Date()): Date {
  const start = new Date(today);
  start.setHours(12, 0, 0, 0);
  start.setDate(start.getDate() - start.getDay() - (weeks - 1) * 7);
  return start;
}

/**
 * The days practiced lately, a week to a row. A record and nothing more: a day
 * was practiced or it was not, and there is no run of days to keep up.
 */
export function PracticeDays({ days, weeks }: { days: CalendarDay[]; weeks: number }) {
  const practiced = new Set(days.map((d) => d.day));
  const today = isoDay(new Date());
  const cursor = calendarStart(weeks);
  const cells = Array.from({ length: weeks * 7 }, () => {
    const day = isoDay(cursor);
    const label = cursor.getDate();
    // By the calendar, not by 24 hours: after the clocks change those part ways.
    cursor.setDate(cursor.getDate() + 1);
    return { day, label };
  });
  const n = cells.filter((c) => practiced.has(c.day)).length;

  return (
    <>
      <p>
        You practiced on {n} {n === 1 ? "day" : "days"} in the last {weeks} weeks.
      </p>
      {/* The sentence says what the picture shows, so only it is read out. */}
      <div aria-hidden="true" className="mt-3 grid w-max grid-cols-7 gap-x-2 gap-y-1 text-center text-sm tabular-nums">
        {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
          <span key={i} className="text-quiet">
            {d}
          </span>
        ))}
        {cells.map(({ day, label }) => (
          <span
            key={day}
            className={`grid h-8 w-8 place-items-center rounded-full ${
              practiced.has(day) ? "bg-bar font-semibold" : day > today ? "invisible" : "text-quiet"
            }`}
          >
            {label}
          </span>
        ))}
      </div>
    </>
  );
}
