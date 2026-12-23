import { useEffect, useMemo, useRef, useState } from "react";

import type { Skill } from "../api";
import { STATUS_COLOR, ancestors, descendants, statusText } from "../skillUi";
import { isSecondClick } from "../step";
import { langOf } from "../study";

const NODE_W = 188;
const NODE_W_MIN = 150;
const COL_GAP_MIN = 28;
const NODE_H = 44;
const COL_GAP = 76;
const ROW_GAP = 14;
const PAD = 8;

interface Placed {
  skill: Skill;
  x: number;
  y: number;
  layer: number;
}

/**
 * Layered left-to-right layout: a skill sits one column right of its deepest
 * prerequisite, so reading left to right is reading "built on" order.
 * Within a column, nodes are ordered by the barycenter of their neighbours,
 * swept a few times each way, which removes most crossings on graphs this size.
 */
function layout(skills: Skill[]): { nodes: Placed[]; columns: number; height: number } {
  const ids = new Set(skills.map((s) => s.id));
  const byId = new Map(skills.map((s) => [s.id, s]));
  const reqs = (s: Skill) => s.requires.filter((r) => ids.has(r));

  const layerOf = new Map<string, number>();
  const visit = (id: string): number => {
    const known = layerOf.get(id);
    if (known !== undefined) return known;
    const s = byId.get(id)!;
    const l = reqs(s).reduce((m, r) => Math.max(m, visit(r) + 1), 0);
    layerOf.set(id, l);
    return l;
  };
  skills.forEach((s) => visit(s.id));

  const layers: string[][] = [];
  for (const s of skills) (layers[layerOf.get(s.id)!] ??= []).push(s.id);

  const users = new Map<string, string[]>();
  for (const s of skills) for (const r of reqs(s)) users.set(r, [...(users.get(r) ?? []), s.id]);

  const pos = new Map<string, number>();
  const index = () => layers.forEach((col) => col.forEach((id, i) => pos.set(id, i)));
  index();
  const bary = (id: string, neighbours: string[]) =>
    neighbours.length ? neighbours.reduce((t, n) => t + pos.get(n)!, 0) / neighbours.length : pos.get(id)!;
  for (let sweep = 0; sweep < 6; sweep++) {
    const down = sweep % 2 === 0;
    const order = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const col of order) {
      const score = new Map(col.map((id) => [id, bary(id, down ? reqs(byId.get(id)!) : users.get(id) ?? [])]));
      col.sort((a, b) => score.get(a)! - score.get(b)!);
      col.forEach((id, i) => pos.set(id, i));
    }
  }

  const tallest = Math.max(...layers.map((c) => c.length));
  const height = PAD * 2 + tallest * NODE_H + (tallest - 1) * ROW_GAP;
  const nodes: Placed[] = [];
  layers.forEach((col, l) => {
    // Centre each column vertically so short columns sit level with the tall one.
    const colH = col.length * NODE_H + (col.length - 1) * ROW_GAP;
    const top = PAD + (height - PAD * 2 - colH) / 2;
    col.forEach((id, i) => {
      nodes.push({ skill: byId.get(id)!, layer: l, x: 0, y: top + i * (NODE_H + ROW_GAP) });
    });
  });
  return { nodes, columns: layers.length, height };
}

/**
 * Fits the columns to the space there is: column gaps shrink first, then
 * nodes narrow, and past that the drawing scrolls sideways. It never scales:
 * ten columns squeezed into a card left labels too small to read.
 */
function fit(columns: number, avail: number): { nodeW: number; gap: number; width: number } {
  const inner = avail - PAD * 2;
  const gaps = Math.max(columns - 1, 1);
  let nodeW = NODE_W;
  let gap = Math.min(COL_GAP, Math.max(COL_GAP_MIN, Math.floor((inner - columns * NODE_W) / gaps)));
  if (columns * nodeW + (columns - 1) * gap > inner) {
    nodeW = Math.max(NODE_W_MIN, Math.floor((inner - (columns - 1) * gap) / columns));
  }
  return { nodeW, gap, width: PAD * 2 + columns * nodeW + (columns - 1) * gap };
}

/** Width of the element, kept current as it resizes. */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

function truncate(text: string, max: number): string {
  // Hangul is roughly twice as wide as Latin at the same size.
  let w = 0;
  for (let i = 0; i < text.length; i++) {
    w += /[㄰-㆏가-힯]/.test(text[i]!) ? 2 : 1;
    if (w > max) return text.slice(0, i) + "…";
  }
  return text;
}

/**
 * The skill graph: prerequisites on the left, what they unlock on the right.
 * Hovering or selecting a skill lights its whole lineage — everything it is
 * built on and everything built on it — and dims the rest, which is the
 * question this view exists to answer.
 */
export function SkillGraph({
  skills,
  selected,
  onSelect,
  roots = new Set<string>(),
  context = new Set<string>(),
}: {
  skills: Skill[];
  selected: string | null;
  onSelect: (id: string) => void;
  /** Findings to mark as the place to start. */
  roots?: Set<string>;
  /** Skills drawn only as context: shown quieter, never as a finding. */
  context?: Set<string>;
}) {
  const [hover, setHover] = useState<string | null>(null);
  // A node that is redrawn away under the pointer never says it was left.
  useEffect(() => setHover(null), [skills]);
  const [box, avail] = useWidth<HTMLDivElement>();
  const base = useMemo(() => layout(skills), [skills]);
  const { nodeW, gap, width } = fit(base.columns, avail || 2000);
  const height = base.height;
  const nodes = useMemo(
    () => base.nodes.map((n) => ({ ...n, x: PAD + n.layer * (nodeW + gap) })),
    [base, nodeW, gap],
  );
  const chars = Math.floor((nodeW - 22) / 7.5);
  const at = useMemo(() => new Map(nodes.map((n) => [n.skill.id, n])), [nodes]);

  // Bring the selected skill into the part of the drawing that shows.
  const chosen = selected ? at.get(selected) : undefined;
  useEffect(() => {
    const el = box.current;
    if (!el || !chosen) return;
    el.scrollLeft = chosen.x + nodeW / 2 - el.clientWidth / 2;
  }, [box, chosen, nodeW]);

  const focus = hover ?? selected;
  const lit = useMemo(() => {
    if (!focus || !at.has(focus)) return null;
    const byId = new Map(skills.map((s) => [s.id, s]));
    return new Set([focus, ...ancestors(focus, byId), ...descendants(focus, skills)]);
  }, [focus, at, skills]);

  const edges = nodes.flatMap((n) =>
    n.skill.requires
      .filter((r) => at.has(r))
      .map((r) => ({ from: at.get(r)!, to: n })),
  );

  return (
    <div ref={box} className="overflow-x-auto">
      {skills.length === 0 && (
        <p className="px-1 py-6 text-sm text-stone-500 dark:text-stone-400">
          Nothing to draw in this view yet.
        </p>
      )}
      {/* Laid out to the card's width where it can be; see fit. */}
      {skills.length > 0 && (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label="Skill graph. Prerequisites on the left, the skills built on them to the right."
          className="block"
        >
          {edges.map(({ from, to }) => {
            const x1 = from.x + nodeW;
            const y1 = from.y + NODE_H / 2;
            const x2 = to.x;
            const y2 = to.y + NODE_H / 2;
            const mid = (x1 + x2) / 2;
            const on = lit ? lit.has(from.skill.id) && lit.has(to.skill.id) : true;
            return (
              <path
                key={from.skill.id + ">" + to.skill.id}
                d={`M${x1},${y1} C${mid},${y1} ${mid},${y2} ${x2},${y2}`}
                fill="none"
                strokeWidth={lit && on ? 1.75 : 1.25}
                className={
                  lit && on
                    ? "stroke-stone-500 dark:stroke-stone-400"
                    : lit
                      ? "stroke-stone-200 dark:stroke-stone-800"
                      : "stroke-stone-300 dark:stroke-stone-700"
                }
              />
            );
          })}

          {nodes.map(({ skill: s, x, y }) => {
            const dim = lit !== null && !lit.has(s.id);
            const quiet = context.has(s.id) && (lit === null || !lit.has(s.id));
            const isSel = selected === s.id;
            return (
              <g
                key={s.id}
                data-skill={s.id}
                transform={`translate(${x},${y})`}
                onMouseEnter={() => setHover(s.id)}
                onMouseLeave={() => setHover(null)}
                // Keyboard focus traces a lineage the way hovering does.
                // A tap, or focus handed back after closing a panel, does not:
                // there would be no way to put the graph back.
                onFocus={(e) => {
                  if (!e.currentTarget.matches(":focus-visible")) return;
                  setHover(s.id);
                  // Browsers do not bring all of an SVG shape into view.
                  e.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
                }}
                onBlur={() => setHover(null)}
                // Selecting twice deselects, so a double-click would do nothing.
                onClick={(e) => {
                  if (!isSecondClick(e)) onSelect(s.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    // A held key would open and close it over and over.
                    if (!e.repeat) onSelect(s.id);
                  }
                }}
                tabIndex={0}
                className="cursor-pointer [&:focus-visible>rect:first-of-type]:stroke-stone-900 [&:focus-visible>rect:first-of-type]:stroke-2 dark:[&:focus-visible>rect:first-of-type]:stroke-stone-100"
                style={{ opacity: dim ? 0.28 : quiet ? 0.55 : 1, transition: "opacity 120ms" }}
                role="button"
                lang={langOf(s.title)}
                aria-pressed={isSel}
                aria-label={`${s.title}: ${statusText(s.mastery)}${roots.has(s.id) ? ", start here" : ""}`}
              >
                <title>{`${s.title} — ${statusText(s.mastery)}`}</title>
                <rect
                  width={nodeW}
                  height={NODE_H}
                  rx={8}
                  strokeWidth={isSel ? 1.75 : 1}
                  className={
                    isSel
                      ? "fill-white stroke-stone-800 dark:fill-stone-900 dark:stroke-stone-200"
                      : "fill-white stroke-stone-200 dark:fill-stone-900 dark:stroke-stone-700"
                  }
                />
                <rect x={0} y={0} width={4} height={NODE_H} rx={2} fill={STATUS_COLOR[s.mastery.status]} />
                <text
                  x={14}
                  y={18}
                  lang={langOf(s.title)}
                  className="fill-stone-900 text-[13px] dark:fill-stone-100"
                >
                  {truncate(s.title, chars)}
                </text>
                <circle cx={17} cy={31} r={3} fill={STATUS_COLOR[s.mastery.status]} />
                <text x={25} y={34.5} className="fill-stone-500 text-[11px] dark:fill-stone-400">
                  {statusText(s.mastery)}
                  {roots.has(s.id) ? "  ·  start here" : ""}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
