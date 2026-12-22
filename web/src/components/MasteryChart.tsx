import { useState } from "react";

import type { MasteryPoint } from "../api";
import { pctText } from "../skillUi";

/**
 * Mastery over time for one skill: a single 2px line on a 0–100% scale, with
 * the two status thresholds (60%, 80%) as hairlines so "is it solid yet" reads
 * straight off the chart. One series, so no legend; hover gives the day.
 */
export function MasteryChart({ points }: { points: MasteryPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (points.length === 0) {
    return (
      <p className="text-sm text-stone-500 dark:text-stone-400">No practice on this skill yet.</p>
    );
  }

  const w = 320;
  const h = 96;
  const left = 30;
  const right = 8;
  const top = 6;
  const bottom = 18;
  const plotW = w - left - right;
  const plotH = h - top - bottom;
  const x = (i: number) => left + (points.length === 1 ? plotW : (i / (points.length - 1)) * plotW);
  const y = (v: number) => top + (1 - v) * plotH;
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.mastery)}`).join(" ");
  const shown = hover ?? points.length - 1;
  const p = points[shown]!;

  return (
    <div>
      <svg
        width="100%"
        viewBox={`0 0 ${w} ${h}`}
        role="img"
        aria-label={`Mastery over ${points.length} practice ${points.length === 1 ? "day" : "days"}, ${pctText(points[points.length - 1]!.mastery)} on ${points[points.length - 1]!.day}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          const px = ((e.clientX - box.left) / box.width) * w;
          const i = Math.round(((px - left) / plotW) * (points.length - 1));
          setHover(Math.max(0, Math.min(points.length - 1, i)));
        }}
      >
        {[0.6, 0.8].map((t) => (
          <g key={t}>
            <line x1={left} x2={w - right} y1={y(t)} y2={y(t)} strokeWidth={1} className="stroke-stone-200 dark:stroke-stone-800" strokeDasharray="2 3" />
            <text x={left - 6} y={y(t) + 3.5} textAnchor="end" className="fill-stone-500 text-[10px] dark:fill-stone-400">
              {t * 100}
            </text>
          </g>
        ))}
        <line x1={left} x2={w - right} y1={y(0)} y2={y(0)} strokeWidth={1} className="stroke-stone-300 dark:stroke-stone-700" />
        <path d={line} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-stone-700 dark:stroke-stone-200" />
        {hover !== null && (
          <line x1={x(shown)} x2={x(shown)} y1={top} y2={top + plotH} strokeWidth={1} className="stroke-stone-300 dark:stroke-stone-700" />
        )}
        <circle cx={x(shown)} cy={y(p.mastery)} r={4} strokeWidth={2} className="fill-stone-700 stroke-white dark:fill-stone-200 dark:stroke-stone-950" />
        <text x={left} y={h - 4} className="fill-stone-500 text-[10px] dark:fill-stone-400">
          {points[0]!.day}
        </text>
        {points.length > 1 && (
          <text x={w - right} y={h - 4} textAnchor="end" className="fill-stone-500 text-[10px] dark:fill-stone-400">
            {points[points.length - 1]!.day}
          </text>
        )}
      </svg>
      <p className="mt-1 text-xs tabular-nums text-stone-500 dark:text-stone-400">
        {p.day} · {pctText(p.mastery)} mastery
      </p>
    </div>
  );
}
