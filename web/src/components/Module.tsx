import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";

import { api, type StudyMode } from "../api";
import { MODULES } from "../modules";
import { ErrorBox, Page } from "./Page";

/** The header every study module shares: where you are, and a way out. */
export function ModuleHeader({
  chapterId,
  title,
  done,
  total,
  fraction,
}: {
  chapterId: number;
  title: string;
  done: number;
  total: number;
  /**
   * Overrides what the bar draws, when the count is not the whole story. The
   * learn module needs it: a word that has passed multiple choice but not
   * typing is genuinely part-way, and without partial credit the bar sits at
   * zero for the entire first pass and reads as broken.
   */
  fraction?: number;
}) {
  const value = fraction ?? (total === 0 ? 0 : done / total);
  const pct = Math.round(value * 100);
  return (
    <div className="mb-6">
      <div className="flex items-baseline justify-between">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <Link to={`/chapters/${chapterId}`} className="text-sm text-stone-500 hover:underline">
          Leave
        </Link>
      </div>
      <div className="mt-2 h-1 w-full overflow-hidden rounded bg-stone-200 dark:bg-stone-800">
        <div className="h-full bg-stone-600 dark:bg-stone-400" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs tabular-nums text-stone-500">
        {done} / {total}
      </p>
    </div>
  );
}

/**
 * The end of a module: the score, and the next step in the flow.
 *
 * Ending the session happens here rather than on the last card so that the
 * score shown is the one the server computed and stored. Two definitions of a
 * score — one in the UI, one in SQL — is how a dashboard starts disagreeing
 * with the screen it came from.
 */
export function ModuleDone({
  chapterId,
  mode,
  finish,
  summary,
  error,
}: {
  chapterId: number;
  mode: StudyMode;
  finish: () => Promise<{ score: number | null } | null>;
  summary?: ReactNode;
  error?: unknown;
}) {
  const [result, setResult] = useState<{ score: number | null } | null | undefined>(undefined);
  const navigate = useNavigate();

  useEffect(() => {
    let live = true;
    finish().then((r) => {
      if (live) setResult(r);
    });
    return () => {
      live = false;
    };
  }, [finish]);

  const index = MODULES.findIndex((m) => m.mode === mode);
  const next = MODULES[index + 1];
  const nextRoute = next ? MODULE_ROUTES[next.mode] : undefined;

  return (
    <div className="rounded-lg border border-stone-200 bg-white px-5 py-5 dark:border-stone-800 dark:bg-stone-900">
      <h2 className="text-lg font-semibold">Finished</h2>

      {result === undefined && <p className="mt-2 text-sm text-stone-500">Saving…</p>}
      {result?.score != null && (
        <p className="mt-2 text-sm text-stone-600 dark:text-stone-300">
          Scored <span className="font-semibold">{Math.round(result.score * 100)}%</span> — the
          share of items you got right on the first try.
        </p>
      )}
      {result === null && (
        <p className="mt-2 text-sm text-stone-500">
          Nothing was recorded, so there is no score for this run.
        </p>
      )}

      {summary && <div className="mt-3 text-sm text-stone-600 dark:text-stone-300">{summary}</div>}
      {error != null && (
        <div className="mt-3">
          <ErrorBox error={error} />
        </div>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        {next && nextRoute && (
          <button
            type="button"
            onClick={() => navigate(`/chapters/${chapterId}/${nextRoute}`)}
            className="rounded-md bg-stone-800 px-4 py-2 text-sm font-medium text-white hover:bg-stone-700 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white"
          >
            Next: {next.name}
          </button>
        )}
        <Link
          to={`/chapters/${chapterId}`}
          className="rounded-md border border-stone-300 px-4 py-2 text-sm hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500"
        >
          Back to chapter
        </Link>
      </div>
    </div>
  );
}

/** Route segment for each module. Conversation has no screen yet. */
export const MODULE_ROUTES: Partial<Record<StudyMode, string>> = {
  vocab_flip: "flashcards",
  vocab_learn: "learn",
  grammar: "grammar",
  comprehension: "comprehension",
};

/** Wraps a module screen so the empty and loading cases are written once. */
export function ModuleFrame({
  loading,
  error,
  empty,
  children,
}: {
  loading: boolean;
  error: unknown;
  empty?: string;
  children: ReactNode;
}) {
  if (loading) return <Page><p className="text-sm text-stone-500">Loading…</p></Page>;
  if (error) return <Page><ErrorBox error={error} /></Page>;
  if (empty) return <Page><p className="text-sm text-stone-500">{empty}</p></Page>;
  return <Page>{children}</Page>;
}

/** Speaks Korean text, and disappears once the sidecar proves absent. */
export function SpeakButton({ text }: { text: string }) {
  const [broken, setBroken] = useState(false);
  if (broken) return null;
  return (
    <button
      type="button"
      aria-label={`Play ${text}`}
      onClick={(e) => {
        e.stopPropagation();
        const audio = new Audio(api.ttsURL(text));
        // No sidecar running is the normal state today, not an error worth
        // showing: the button removes itself and studying continues.
        audio.onerror = () => setBroken(true);
        void audio.play().catch(() => setBroken(true));
      }}
      className="inline-block align-middle text-stone-400 transition-colors hover:text-stone-700 dark:hover:text-stone-200"
    >
      <VolumeIcon />
    </button>
  );
}

/** A speaker with two waves. Inherits colour and sits on the text baseline. */
function VolumeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M11 5 6 9H2v6h4l5 4z" fill="currentColor" stroke="none" />
      <path d="M15.5 8.5a5 5 0 0 1 0 7" />
      <path d="M18.5 5.5a9 9 0 0 1 0 13" />
    </svg>
  );
}
