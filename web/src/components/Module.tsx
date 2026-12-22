import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router";

import { api, isNotFound, type StudyMode } from "../api";
import { speak, useKoreanVoice } from "../audio";
import { useHealth } from "../health";
import { MODULES } from "../modules";
import { isSecondClick, useStep } from "../step";
import { refreshProgress, type PickedUp } from "../study";
import {
  BackLink,
  DocTitle,
  ErrorBox,
  isChapterId,
  Loading,
  NotFound,
  Page,
  primaryButton,
  SaveError,
  secondaryButton,
} from "./Page";

/** The header every study module shares: where you are, and a way out. */
export function ModuleHeader({
  chapterId,
  title,
  done,
  total,
  fraction,
  error,
  pickedUp,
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
  /** An answer still waiting to be saved, or lost. */
  error?: unknown;
  /** Left out on the finish screen, where there is nothing to pick up. */
  pickedUp?: PickedUp;
}) {
  const value = fraction ?? (total === 0 ? 0 : done / total);
  const pct = Math.round(value * 100);
  return (
    <div className="mb-6">
      <DocTitle page={title} />
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <BackLink to={`/chapters/${chapterId}`}>Lesson</BackLink>
      </div>
      {/* The count under it says the same thing in words. */}
      <div
        aria-hidden="true"
        className="mt-2 h-1 w-full overflow-hidden rounded bg-stone-200 dark:bg-stone-800"
      >
        <div
          className="h-full bg-stone-600 transition-[width] dark:bg-stone-400"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-1 text-xs tabular-nums text-stone-500 dark:text-stone-400">
        {done} of {total}
        {pickedUp && <PickedUpNote run={pickedUp} />}
      </p>
      <SaveError error={error} className="mt-3" />
    </div>
  );
}

/**
 * On the count's own line, that a run was picked up part way, and the way back
 * to its beginning. It is said until the next step is taken; the button stays,
 * since wanting a fresh start is often noticed a question or two later.
 */
export function PickedUpNote({ run }: { run: PickedUp }) {
  if (!run.resumed) return null;
  return (
    <>
      {!run.moved && <span role="status"> · Picking up where you left off</span>}
      <span aria-hidden="true"> · </span>
      {/* Padded past its text, so a thumb can hit it without the line growing. */}
      <button
        type="button"
        onClick={run.startOver}
        className="-mx-2 -my-3 px-2 py-3 underline decoration-stone-300 underline-offset-4 hover:text-stone-800 dark:decoration-stone-600 dark:hover:text-stone-200"
      >
        Start over
      </button>
    </>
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
  // Land on the next step, so finishing one module and starting the next is
  // Enter, Enter from the keyboard.
  const step = useStep<HTMLAnchorElement>({ top: true });
  const qc = useQueryClient();

  useEffect(() => {
    let live = true;
    void finish().then((r) => {
      if (live) setResult(r);
      void refreshProgress(qc);
    });
    return () => {
      live = false;
    };
  }, [finish, qc]);

  // The next module that has a screen. Conversation has none yet, so the
  // last real module ends with the way back rather than a dead link.
  const index = MODULES.findIndex((m) => m.mode === mode);
  // Read from the cache the chapter page already filled, so this costs no
  // request; until it is known, any module with a screen is assumed to apply.
  const counts = useQuery({
    queryKey: ["chapter", chapterId],
    queryFn: () => api.chapter(chapterId),
  }).data?.counts;
  const next = MODULES.slice(index + 1).find(
    (m) => MODULE_ROUTES[m.mode] !== undefined && (!counts || m.requires(counts)),
  );
  const nextRoute = next ? MODULE_ROUTES[next.mode] : undefined;

  return (
    <div className="rounded-lg border border-stone-200 bg-white px-5 py-5 dark:border-stone-800 dark:bg-stone-900">
      <h2 className="text-lg font-semibold">Finished</h2>

      <div role="status">
        {result === undefined && (
          <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">Saving…</p>
        )}
        {result?.score != null && (
          <p className="mt-2 text-sm text-stone-600 dark:text-stone-300">
            Scored <span className="font-semibold">{Math.round(result.score * 100)}%</span>, the
            share of items you got right on the first try.
          </p>
        )}
        {result != null && result.score == null && (
          <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">Your answers are saved.</p>
        )}
        {result === null && error == null && (
          <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
            Nothing was answered, so there is no score for this run.
          </p>
        )}
      </div>

      {summary && <div className="mt-3 text-sm text-stone-600 dark:text-stone-300">{summary}</div>}
      <SaveError error={error} className="mt-3" />

      <div className="mt-5 flex flex-wrap gap-2">
        {next && nextRoute ? (
          <>
            <Link
              {...step}
              onClick={(e) => isSecondClick(e) && e.preventDefault()}
              to={`/chapters/${chapterId}/${nextRoute}`}
              className={primaryButton}
            >
              Next: {next.name}
            </Link>
            <Link to={`/chapters/${chapterId}`} className={secondaryButton}>
              Back to lesson
            </Link>
          </>
        ) : (
          <Link
            {...step}
            onClick={(e) => isSecondClick(e) && e.preventDefault()}
            to={`/chapters/${chapterId}`}
            className={primaryButton}
          >
            Back to lesson
          </Link>
        )}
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

/**
 * Wraps a module screen so the not-found, empty and loading cases are
 * written once. An id that is not a chapter id at all is never sent to the
 * server, so without the check here it would sit on "Loading…" forever.
 */
export function ModuleFrame({
  chapterId,
  loading,
  error,
  empty,
  children,
}: {
  chapterId: number;
  loading: boolean;
  error: unknown;
  empty?: string;
  children: ReactNode;
}) {
  if (!isChapterId(chapterId) || isNotFound(error)) {
    return (
      <Page>
        <NotFound what="lesson" />
      </Page>
    );
  }
  if (loading) {
    return (
      <Page title="">
        <Loading />
      </Page>
    );
  }
  if (error) {
    return (
      <Page title="Something went wrong">
        <ErrorBox error={error} title="This lesson couldn't be loaded" />
      </Page>
    );
  }
  if (empty) {
    return (
      <Page>
        <p className="text-sm text-stone-500 dark:text-stone-400">{empty}</p>
        <Link to={`/chapters/${chapterId}`} className={`${secondaryButton} mt-4`}>
          Back to lesson
        </Link>
      </Page>
    );
  }
  return <Page>{children}</Page>;
}

/**
 * Whether Korean can be played at all, and through what. `known` is false
 * until the health check answers, so speaker buttons do not appear and then
 * vanish.
 */
export function useSpeech() {
  const health = useHealth();
  const voice = useKoreanVoice();
  return {
    known: health.known && (health.tts || voice !== "unknown"),
    sidecar: health.tts,
    available: health.tts || voice === "yes",
  };
}

/**
 * Speaks Korean text, through the sidecar or the browser's own voice.
 *
 * Renders nothing when neither can speak, so a page of words does not fill
 * with dead buttons. If one play still fails, the button says so and can be
 * tried again: the question it belongs to may have no other way in. `large` is the round button
 * a listening drill plays its prompt from.
 */
export function SpeakButton({
  text,
  label,
  large = false,
}: {
  text: string;
  label?: string;
  large?: boolean;
}) {
  const speech = useSpeech();
  const [failed, setFailed] = useState(false);
  if (!speech.known || !speech.available) return null;

  return (
    <button
      type="button"
      title={failed ? "Audio unavailable" : undefined}
      // A click plays the sound and leaves focus where it was: in the field
      // being typed into, or on the card Space is about to flip.
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        setFailed(false);
        void speak(text, { sidecar: speech.sidecar }).then((ok) => !ok && setFailed(true));
      }}
      className={[
        large
          ? "inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full border transition-colors"
          : "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded align-middle transition-colors",
        failed
          ? "text-stone-300 dark:text-stone-600"
          : large
            ? "border-stone-300 text-stone-700 hover:border-stone-500 hover:text-stone-950 dark:border-stone-600 dark:text-stone-200 dark:hover:border-stone-400 dark:hover:text-white"
            : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100",
        failed && large ? "border-stone-200 dark:border-stone-700" : "",
      ].join(" ")}
    >
      <VolumeIcon size={large ? 22 : 16} />
      {/* lang="en": the button often sits inside Korean text, and the label
          should not be read in a Korean voice. */}
      <span className="sr-only" lang="en">
        {label ?? (
          <>
            Play pronunciation: <span lang="ko">{text}</span>
          </>
        )}
        {failed && " (audio unavailable)"}
      </span>
    </button>
  );
}

/** A speaker with two waves. Inherits colour and sits on the text baseline. */
function VolumeIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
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
