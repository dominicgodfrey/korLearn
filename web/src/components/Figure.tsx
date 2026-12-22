import type { KeyboardEvent, ReactNode } from "react";

import type { Figure as FigureSpec } from "../api";
import { spokenText } from "../answers";
import { speak } from "../audio";
import { useSpeech } from "./Module";
import { hasHangul } from "../study";
import { Mixed } from "./Page";

/**
 * Draws one lesson figure. Every Korean label can be tapped to hear it, so a
 * chart doubles as a pronunciation reference. `compact` leaves out the title,
 * where a question or a heading beside it already says what it is. Kinds are
 * fixed in seed.go; anything unknown renders nothing rather than a broken box.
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
    <figure className="w-full text-left">
      {!compact && (
        <figcaption className="mb-3">
          <p className="text-lg font-semibold">
            <Mixed>{figure.title}</Mixed>
          </p>
          {figure.caption && (
            <p className="mt-0.5 text-quiet">
              <Mixed>{figure.caption}</Mixed>
            </p>
          )}
        </figcaption>
      )}
      {body}
    </figure>
  );
}

/** How a label shows it was pressed: at once, then fading as it is heard. */
const press =
  "cursor-pointer rounded-lg transition-colors duration-500 hover:bg-soft active:bg-bar active:duration-0";

/**
 * A Korean label you can tap to hear. Plain text when nothing can speak it,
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
      className={`${press} ${className}`}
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
        "cursor-pointer outline-none transition-opacity duration-500 active:opacity-50 active:duration-0 [&:focus-visible>rect]:stroke-ink [&:focus-visible>rect]:stroke-2 [&:hover>rect]:stroke-ink",
    } as const;
  };
}

// ---------------------------------------------------------------- letters

interface LettersData {
  rows: { label: string; note?: string; cells: { glyph: string; say?: string; roman?: string; hint?: string }[] }[];
}

/** Five to a row at every width, so a letter keeps its place on any screen. */
function Letters({ data }: { data: LettersData }) {
  return (
    <div>
      {data.rows.map((row) => (
        <div key={row.label} className="border-t border-line py-3">
          <p>
            <Mixed>{row.label}</Mixed>
            {row.note && (
              <span className="ml-2 text-sm text-quiet">
                <Mixed>{row.note}</Mixed>
              </span>
            )}
          </p>
          <div className="mt-1 grid grid-cols-5">
            {row.cells.map((c) => (
              <Say
                key={c.glyph}
                text={c.say}
                className="flex min-h-16 min-w-0 flex-col items-center py-2 text-center"
              >
                <span lang="ko" className="text-[1.75rem] leading-tight">
                  {c.glyph}
                </span>
                {c.roman && <span className="text-sm text-quiet">{c.roman}</span>}
                {c.hint && <span className="text-xs text-quiet">{c.hint}</span>}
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
      <table className="w-full border-collapse text-left">
        <thead>
          <tr>
            {data.columns.map((c, i) => (
              <th key={i} className="border-b border-line py-2 pr-3 align-bottom text-sm font-normal text-quiet last:pr-0">
                <Mixed>{c}</Mixed>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.rows.map((r, i) => (
            <tr key={i} className="border-b border-line">
              {r.map((cell, j) => (
                <td key={j} className="py-0.5 pr-3 last:pr-0">
                  <Cell text={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** One cell. A list of words, "부엌 · 닭", is a sound to each word. */
function Cell({ text }: { text: string }) {
  // A name or a rule, even one that mentions a letter: "ㅎ aspiration".
  if (!hasHangul(text) || (!spokenText(text) && /[a-z]{2}/i.test(text))) {
    return (
      <span className="text-quiet">
        <Mixed>{text}</Mixed>
      </span>
    );
  }
  const words = text.split(" · ");
  // A few syllables stay on one line; words may take several.
  const short = words.join("").length <= 4;
  return (
    <span className={`-ml-2 flex ${short ? "" : "flex-wrap"}`}>
      {words.map((word) => (
        <Say
          key={word}
          text={spokenText(word)}
          lang="ko"
          className="inline-flex min-h-11 min-w-11 items-center px-2 text-left text-lg leading-snug"
        >
          {word}
        </Say>
      ))}
    </span>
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
      // It shrinks to fit a phone, but not so far that the labels cannot be
      // read; past that the box around it scrolls.
      style={{ width: "100%", maxWidth: data.width, minWidth: data.width * 0.7 }}
      className="block"
      role="group"
      aria-label={label}
    >
      {places.map((p) => {
        const kind = p.kind ?? "building";
        const cls =
          kind === "area"
            ? "fill-soft stroke-line"
            : kind === "path"
              ? "fill-soft stroke-none"
              : kind === "object"
                ? "fill-ink stroke-none"
                : "fill-paper stroke-bar";
        const textCls = kind === "object" ? "fill-paper" : "fill-ink";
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
                  className={`text-[15px] ${textCls}`}
                >
                  {p.ko}
                </text>
                {p.en && kind !== "object" && kind !== "area" && (
                  <text
                    x={p.x + p.w / 2}
                    y={labelAtTop ? p.y + 33 : p.y + p.h / 2 + 14}
                    textAnchor="middle"
                    className="fill-quiet text-[11px]"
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
          <circle cx={data.marker.x} cy={data.marker.y} r={7} strokeWidth={2} className="fill-bad stroke-paper" />
          <text x={data.marker.x + 11} y={data.marker.y + 4} className="fill-ink text-[13px] font-medium">
            {data.marker.label}
          </text>
        </g>
      )}
      {data.compass && (
        <g transform={`translate(${data.width - 28},28)`} className="fill-quiet text-[11px]">
          <path d="M0,-14 L4,0 L0,-3 L-4,0 Z" className="fill-quiet" />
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
  const H = 56;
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
      style={{ width: "100%", maxWidth: width + 8, minWidth: (width + 8) * 0.7 }}
      className="block"
      role="group"
      aria-label={label}
    >
      {(data.couples ?? []).map(([a, b]) => {
        const A = at.get(a)!;
        const B = at.get(b)!;
        return <line key={a + b} x1={A.x + W} y1={A.y + H / 2} x2={B.x} y2={B.y + H / 2} className="stroke-bar" />;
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
            className="stroke-bar"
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
                ? "fill-ink"
                : "fill-paper stroke-bar"
            }
          />
          {/* The "me" box is filled in the focus stroke's own colour, so its
              focus ring sits just outside it, against the background. No
              stroke until focused. */}
          {p.me && <rect x={-3} y={-3} width={W + 6} height={H + 6} rx={10} fill="none" />}
          <text
            x={W / 2}
            y={25}
            textAnchor="middle"
            lang="ko"
            className={`text-[16px] ${p.me ? "fill-paper" : "fill-ink"}`}
          >
            {p.ko}
          </text>
          <text
            x={W / 2}
            y={43}
            textAnchor="middle"
            className={`text-[11px] ${p.me ? "fill-bar" : "fill-quiet"}`}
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
    <ol className="border-t border-line">
      {data.events.map((e, i) => (
        <li
          key={i}
          className="grid grid-cols-[5.5rem_minmax(0,1fr)] items-center gap-x-3 border-b border-line py-1"
        >
          <span className="text-sm tabular-nums text-quiet">{e.time}</span>
          <span className="flex flex-wrap items-center gap-x-1">
            <Say
              text={e.ko}
              lang="ko"
              className="-ml-2 inline-flex min-h-11 items-center px-2 text-left text-lg leading-snug"
            >
              {e.ko}
            </Say>
            {e.en && <span className="text-quiet">{e.en}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}
