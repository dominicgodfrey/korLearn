import type { KeyboardEvent, ReactNode } from "react";

import type { Figure as FigureSpec } from "../api";
import { spokenText } from "../answers";
import { speak } from "../audio";
import { useSpeech } from "./Module";
import { Mixed } from "./Page";

/**
 * Draws one lesson figure. Every Korean label can be clicked to hear it, so a
 * chart doubles as a pronunciation reference. Kinds are fixed in seed.go;
 * anything unknown renders nothing rather than a broken box.
 */
export function Figure({ figure, compact = false }: { figure: FigureSpec; compact?: boolean }) {
  const body = (() => {
    switch (figure.kind) {
      case "letters":
        return <Letters data={figure.data as LettersData} />;
      case "table":
        return <Table data={figure.data as TableData} />;
      case "scene":
        return (
          <div className="overflow-x-auto">
            <Scene data={figure.data as SceneData} label={figure.title} />
          </div>
        );
      case "tree":
        return (
          <div className="overflow-x-auto">
            <Tree data={figure.data as TreeData} label={figure.title} />
          </div>
        );
      case "timeline":
        return <Timeline data={figure.data as TimelineData} />;
      default:
        return null;
    }
  })();
  if (!body) return null;
  return (
    <figure
      className={
        compact
          ? "rounded-lg border border-stone-200 bg-white p-3 dark:border-stone-800 dark:bg-stone-900"
          : "rounded-xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-900"
      }
    >
      {!compact && (
        <figcaption className="mb-4">
          <p className="font-medium">
            <Mixed>{figure.title}</Mixed>
          </p>
          {figure.caption && (
            <p className="mt-0.5 text-sm text-stone-500 dark:text-stone-400">
              <Mixed>{figure.caption}</Mixed>
            </p>
          )}
        </figcaption>
      )}
      {body}
    </figure>
  );
}

/**
 * A Korean label you can click to hear. Plain text when nothing can speak it,
 * so a figure never fills with buttons that do nothing.
 */
function Say({
  text,
  children,
  className = "",
  lang,
}: {
  text?: string;
  children: ReactNode;
  className?: string;
  lang?: string;
}) {
  const speech = useSpeech();
  if (!text || !speech.known || !speech.available) {
    return (
      <span lang={lang} className={className}>
        {children}
      </span>
    );
  }
  return (
    <button
      type="button"
      lang={lang}
      onClick={() => void speak(text, { sidecar: speech.sidecar })}
      title="Play"
      className={`cursor-pointer rounded transition-colors hover:bg-stone-100 dark:hover:bg-stone-800 ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * The same for a label drawn in SVG: a group that plays its Korean on click,
 * Enter or Space, and shows focus on its box. Nothing when audio is off.
 */
function useSayProps() {
  const speech = useSpeech();
  return (text: string, label: string) => {
    if (!speech.known || !speech.available) return {};
    const play = () => void speak(text, { sidecar: speech.sidecar });
    return {
      role: "button",
      tabIndex: 0,
      "aria-label": label,
      onClick: play,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          play();
        }
      },
      className:
        "cursor-pointer [&:focus-visible>rect]:stroke-stone-900 [&:focus-visible>rect]:stroke-2 dark:[&:focus-visible>rect]:stroke-stone-100",
    } as const;
  };
}

const HANGUL = /[가-힣]/;

// ---------------------------------------------------------------- letters

interface LettersData {
  rows: { label: string; note?: string; cells: { glyph: string; say?: string; roman?: string; hint?: string }[] }[];
}

function Letters({ data }: { data: LettersData }) {
  return (
    <div className="space-y-5">
      {data.rows.map((row) => (
        <div key={row.label}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-stone-500 dark:text-stone-400">
            {row.label}
            {row.note && (
              <span className="ml-2 font-normal normal-case tracking-normal text-stone-500 dark:text-stone-400">
                {row.note}
              </span>
            )}
          </p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(76px,1fr))] gap-2">
            {row.cells.map((c) => (
              <Say
                key={c.glyph}
                text={c.say}
                className="flex flex-col items-center rounded-lg border border-stone-200 px-2 py-2.5 text-center dark:border-stone-700"
              >
                <span lang="ko" className="text-2xl leading-none text-stone-900 dark:text-stone-100">
                  {c.glyph}
                </span>
                {c.roman && <span className="mt-1.5 text-xs tabular-nums text-stone-600 dark:text-stone-300">{c.roman}</span>}
                {c.hint && (
                  <span className="mt-0.5 text-[11px] leading-tight text-stone-500 dark:text-stone-400">
                    {c.hint}
                  </span>
                )}
              </Say>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- table

interface TableData {
  columns: string[];
  rows: string[][];
}

function Table({ data }: { data: TableData }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr>
            {data.columns.map((c, i) => (
              <th
                key={i}
                className="border-b border-stone-200 px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-stone-500 dark:border-stone-700 dark:text-stone-400"
              >
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i} className="border-b border-stone-100 last:border-0 dark:border-stone-800">
              {r.map((cell, j) => (
                <td key={j} className="px-3 py-1.5 align-top">
                  {HANGUL.test(cell) ? (
                    <Say
                      text={spokenText(cell)}
                      lang="ko"
                      className="-mx-1 px-1 text-left text-stone-900 dark:text-stone-100"
                    >
                      {cell}
                    </Say>
                  ) : (
                    <span className="text-stone-600 dark:text-stone-300">{cell}</span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- scene

interface SceneData {
  width: number;
  height: number;
  /** Places and objects, drawn as labelled boxes. kind "object" is drawn small and dark. */
  places: { id: string; ko: string; en?: string; x: number; y: number; w: number; h: number; kind?: "area" | "building" | "object" | "path"; label?: "top" }[];
  /** Optional marker: "you are here" or the thing a question asks about. */
  marker?: { x: number; y: number; label: string };
  compass?: boolean;
}

function Scene({ data, label }: { data: SceneData; label: string }) {
  const say = useSayProps();
  const order = { area: 0, path: 1, building: 2, object: 3 } as const;
  const places = [...data.places].sort((a, b) => order[a.kind ?? "building"] - order[b.kind ?? "building"]);
  return (
    <svg
      viewBox={`0 0 ${data.width} ${data.height}`}
      // Near its natural size on a phone too, where the labels would shrink
      // past reading; the box around it scrolls.
      style={{ width: "100%", maxWidth: data.width, minWidth: data.width * 0.85 }}
      className="block"
      role="group"
      aria-label={label}
    >
      {places.map((p) => {
        const kind = p.kind ?? "building";
        const cls =
          kind === "area"
            ? "fill-stone-50 stroke-stone-200 dark:fill-stone-950 dark:stroke-stone-800"
            : kind === "path"
              ? "fill-stone-100 stroke-none dark:fill-stone-800"
              : kind === "object"
                ? "fill-stone-700 stroke-none dark:fill-stone-300"
                : "fill-white stroke-stone-300 dark:fill-stone-900 dark:stroke-stone-600";
        const textCls = kind === "object" ? "fill-white dark:fill-stone-900" : "fill-stone-800 dark:fill-stone-100";
        // Areas and boxes with something drawn inside them label at the top.
        const labelAtTop = kind === "area" || p.label === "top";
        return (
          <g key={p.id} {...say(p.ko, p.en ? `${p.ko}, ${p.en}` : p.ko)}>
            <title>{p.en ? `${p.ko} — ${p.en}` : p.ko}</title>
            <rect x={p.x} y={p.y} width={p.w} height={p.h} rx={kind === "object" ? 4 : 8} strokeWidth={1} className={cls} />
            {kind !== "path" && (
              <>
                <text
                  x={p.x + p.w / 2}
                  y={labelAtTop ? p.y + 18 : p.y + p.h / 2 + (p.en && kind !== "object" ? -2 : 4)}
                  textAnchor="middle"
                  lang="ko"
                  className={`text-[13px] ${textCls}`}
                >
                  {p.ko}
                </text>
                {p.en && kind !== "object" && kind !== "area" && (
                  <text
                    x={p.x + p.w / 2}
                    y={labelAtTop ? p.y + 31 : p.y + p.h / 2 + 13}
                    textAnchor="middle"
                    className="fill-stone-500 text-[10px] dark:fill-stone-400"
                  >
                    {p.en}
                  </text>
                )}
              </>
            )}
          </g>
        );
      })}
      {data.marker && (
        <g>
          <circle cx={data.marker.x} cy={data.marker.y} r={7} fill="#dc3c3d" stroke="white" strokeWidth={2} />
          <text x={data.marker.x + 11} y={data.marker.y + 4} className="fill-stone-700 text-[11px] font-medium dark:fill-stone-200">
            {data.marker.label}
          </text>
        </g>
      )}
      {data.compass && (
        <g transform={`translate(${data.width - 28},28)`} className="fill-stone-400 text-[10px]">
          <path d="M0,-14 L4,0 L0,-3 L-4,0 Z" className="fill-stone-500" />
          <text y={-17} textAnchor="middle">N</text>
        </g>
      )}
    </svg>
  );
}

// ---------------------------------------------------------------- tree

interface TreeData {
  /** row 0 is the oldest generation; col places a person left to right. */
  people: { id: string; ko: string; en: string; row: number; col: number; me?: boolean }[];
  /** [parent couple's left id, child id]: a line from the couple down to the child. */
  children?: [string, string][];
  /** Married couples, drawn joined. */
  couples?: [string, string][];
}

function Tree({ data, label }: { data: TreeData; label: string }) {
  const say = useSayProps();
  const W = 104;
  const H = 48;
  const GX = 18;
  const GY = 44;
  const cols = Math.max(...data.people.map((p) => p.col)) + 1;
  const rows = Math.max(...data.people.map((p) => p.row)) + 1;
  const width = cols * W + (cols - 1) * GX;
  const height = rows * H + (rows - 1) * GY;
  const at = new Map(data.people.map((p) => [p.id, { x: p.col * (W + GX), y: p.row * (H + GY), p }]));
  const coupleOf = new Map<string, string>();
  for (const [a, b] of data.couples ?? []) {
    coupleOf.set(a, b);
    coupleOf.set(b, a);
  }
  return (
    <svg
      viewBox={`-4 -4 ${width + 8} ${height + 8}`}
      style={{ width: "100%", maxWidth: width + 8, minWidth: (width + 8) * 0.85 }}
      className="block"
      role="group"
      aria-label={label}
    >
      {(data.couples ?? []).map(([a, b]) => {
        const A = at.get(a)!;
        const B = at.get(b)!;
        return <line key={a + b} x1={A.x + W} y1={A.y + H / 2} x2={B.x} y2={B.y + H / 2} className="stroke-stone-300 dark:stroke-stone-600" />;
      })}
      {(data.children ?? []).map(([parent, child]) => {
        const P = at.get(parent)!;
        const C = at.get(child)!;
        const partner = coupleOf.has(parent) ? at.get(coupleOf.get(parent)!)! : null;
        const px = partner ? (Math.min(P.x, partner.x) + Math.max(P.x, partner.x) + W) / 2 : P.x + W / 2;
        const py = partner ? P.y + H / 2 : P.y + H;
        const midY = C.y - GY / 2;
        return (
          <path
            key={parent + child}
            d={`M${px},${py} V${midY} H${C.x + W / 2} V${C.y}`}
            fill="none"
            className="stroke-stone-300 dark:stroke-stone-600"
          />
        );
      })}
      {[...at.values()].map(({ x, y, p }) => (
        <g key={p.id} transform={`translate(${x},${y})`} {...say(p.ko, `${p.ko}, ${p.en}`)}>
          <title>{`${p.ko} — ${p.en}`}</title>
          <rect
            width={W}
            height={H}
            rx={8}
            className={
              p.me
                ? "fill-stone-900 dark:fill-stone-100"
                : "fill-white stroke-stone-300 dark:fill-stone-900 dark:stroke-stone-600"
            }
          />
          {/* The "me" box is filled in the focus stroke's own colour, so its
              focus ring sits just outside it, against the background. No
              stroke until focused. */}
          {p.me && <rect x={-3} y={-3} width={W + 6} height={H + 6} rx={10} fill="none" />}
          <text
            x={W / 2}
            y={21}
            textAnchor="middle"
            lang="ko"
            className={`text-[14px] ${p.me ? "fill-white dark:fill-stone-900" : "fill-stone-900 dark:fill-stone-100"}`}
          >
            {p.ko}
          </text>
          <text
            x={W / 2}
            y={37}
            textAnchor="middle"
            className={`text-[10px] ${p.me ? "fill-stone-300 dark:fill-stone-600" : "fill-stone-500 dark:fill-stone-400"}`}
          >
            {p.en}
          </text>
        </g>
      ))}
    </svg>
  );
}

// ---------------------------------------------------------------- timeline

interface TimelineData {
  events: { time: string; ko: string; en?: string }[];
}

function Timeline({ data }: { data: TimelineData }) {
  return (
    <ol className="relative ml-2 border-l border-stone-200 dark:border-stone-700">
      {data.events.map((e, i) => (
        <li key={i} className="relative pb-3 pl-5 last:pb-0">
          <span aria-hidden="true" className="absolute -left-[4.5px] top-2 h-2 w-2 rounded-full bg-stone-400" />
          <span className="mr-3 inline-block w-24 text-xs tabular-nums text-stone-500 dark:text-stone-400">
            {e.time}
          </span>
          <Say text={e.ko} lang="ko" className="-mx-1 px-1 text-left text-stone-900 dark:text-stone-100">
            {e.ko}
          </Say>
          {e.en && <span className="ml-2 text-sm text-stone-500 dark:text-stone-400">{e.en}</span>}
        </li>
      ))}
    </ol>
  );
}
