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
  Dock,
  DocTitle,
  ErrorBox,
  isChapterId,
  Loading,
  mainButton,
  NotFound,
  Page,
  quietButton,
  SaveError,
  secondaryButton,
  Sitting,
  Stage,
} from "./Page";
import { Icon } from "./Icon";

/** The header every study module shares: where you are, and a way out. */
export function ModuleHeader({
  chapterId,
  title,
  done,
  total,
  fraction,
  error,
  to,
  pickedUp,
}: {
  /** Left out for a run that is of no one lesson, which gives `to`. */
  chapterId?: number;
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
  /** Where leaving goes, when that is not the lesson. */
  to?: string;
  /** Left out on the finish screen, where there is nothing to pick up. */
  pickedUp?: PickedUp;
}) {
  const value = fraction ?? (total === 0 ? 0 : done / total);
  return (
    <div>
      <DocTitle page={title} />
      <h1 className="sr-only">{title}</h1>
      <div className="-ml-3 flex h-14 items-center gap-3 sm:h-[4.5rem]">
        <Link
          to={to ?? `/chapters/${chapterId}`}
          aria-label="Leave"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-soft"
        >
          <Icon d="m6 6 12 12M18 6 6 18" />
        </Link>
        {/* The count beside it says the same thing in words. */}
        <div aria-hidden="true" className="h-[3px] grow overflow-hidden rounded-full bg-line">
          <div
            className="h-full w-full origin-left bg-action transition-transform duration-200"
            style={{ transform: `scaleX(${value})` }}
          />
        </div>
        <p className="shrink-0 text-sm tabular-nums text-quiet">
          {done} of {total}
        </p>
      </div>
      {pickedUp && <PickedUpNote run={pickedUp} />}
      <SaveError error={error} className="mb-3" />
    </div>
  );
}

/**
 * Under the top line, that a run was picked up part way, and the way back to
 * its beginning. It is said until the next step is taken; the button stays,
 * since wanting a fresh start is often noticed a question or two later.
 */
export function PickedUpNote({ run }: { run: PickedUp }) {
  if (!run.resumed) return null;
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-3 text-sm text-quiet">
      {!run.moved && <span role="status">Picking up where you left off</span>}
      <button type="button" onClick={run.startOver} className={quietButton}>
        Start over
      </button>
    </p>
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
    <>
      <Stage>
        <h2 className="text-3xl font-semibold tracking-tight">Finished</h2>
        <div role="status" className="mt-3">
          {result === undefined && <p className="text-quiet">Saving…</p>}
          {result?.score != null && (
            <p>
              Scored <span className="font-semibold">{Math.round(result.score * 100)}%</span>, the
              share of first tries you got right.
            </p>
          )}
          {result != null && result.score == null && (
            <p className="text-quiet">Your answers are saved.</p>
          )}
          {result === null && error == null && (
            <p className="text-quiet">
              Nothing was answered, so there is no score for this run.
            </p>
          )}
        </div>
        {summary && <div className="mt-3 text-quiet">{summary}</div>}
        <SaveError error={error} className="mt-3" />
      </Stage>
      <Dock>
        <Link
          {...step}
          onClick={(e) => isSecondClick(e) && e.preventDefault()}
          to={`/chapters/${chapterId}${nextRoute ? `/${nextRoute}` : ""}`}
          className={mainButton}
        >
          {next && nextRoute ? `Next: ${next.name}` : "Back to lesson"}
        </Link>
        {nextRoute && (
          <Link to={`/chapters/${chapterId}`} className={quietButton}>
            Back to lesson
          </Link>
        )}
      </Dock>
    </>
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
  wide,
  children,
}: {
  chapterId: number;
  loading: boolean;
  error: unknown;
  empty?: string;
  /** See Sitting. */
  wide?: boolean;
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
        <p className="text-sm text-quiet">{empty}</p>
        <Link to={`/chapters/${chapterId}`} className={`${secondaryButton} mt-4`}>
          Back to lesson
        </Link>
      </Page>
    );
  }
  return <Sitting wide={wide}>{children}</Sitting>;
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
 * a listening drill plays its prompt from; `className` is for a button that
 * stands by itself rather than in a line of text.
 */
export function SpeakButton({
  text,
  label,
  large = false,
  named = false,
  className = "h-6 w-6 rounded text-quiet hover:text-ink",
}: {
  text: string;
  label?: string;
  large?: boolean;
  /** Whether the label is there to be seen, beside the icon. */
  named?: boolean;
  className?: string;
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
          : `inline-flex shrink-0 items-center justify-center align-middle transition-colors ${className}`,
        failed
          ? "text-edge!"
          : large
            ? "border-line text-ink hover:border-edge hover:text-ink"
            : "",
        failed && large ? "border-line" : "",
      ].join(" ")}
    >
      <VolumeIcon size={large || named ? 22 : 16} />
      {/* lang="en": the button often sits inside Korean text, and the label
          should not be read in a Korean voice. */}
      <span className={named ? "" : "sr-only"} lang="en">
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
