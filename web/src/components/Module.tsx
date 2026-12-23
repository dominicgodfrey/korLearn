import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router";

import { isNotFound, type StudyMode } from "../api";
import { speak } from "../audio";
import { lessonName, stepPath, type Here } from "../lesson";
import { useSpeech } from "../speech";
import { isSecondClick, useStep } from "../step";
import { refreshProgress, useUpNext, type PickedUp } from "../study";
import { TaughtUpTo } from "../taught";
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
import { CROSS, Icon, PLAY } from "./Icon";

/** The header every study module shares: where you are, and a way out. */
export function ModuleHeader({
  chapterId,
  title,
  done,
  total,
  fraction,
  again = false,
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
  /** What is asked now was missed earlier in the run, and is back. */
  again?: boolean;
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
          <Icon d={CROSS} />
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
          {again && ", again"}
        </p>
      </div>
      {pickedUp && <PickedUpNote run={pickedUp} />}
      <SaveError error={error} className="mb-3" />
    </div>
  );
}

/**
 * Under the top line, that a run was picked up part way, and the way back to its
 * beginning. Both are there until the next step is taken. Starting over cannot be
 * undone, so it is asked once more, in the same line.
 */
function PickedUpNote({ run }: { run: PickedUp }) {
  const [asking, setAsking] = useState(false);
  // Pressed from the keyboard, which needs to be put somewhere as the buttons change.
  const byKey = useRef(false);
  if (!run.resumed || run.moved) return null;
  const ask = (next: boolean) => (e: MouseEvent) => {
    if (isSecondClick(e)) return;
    byKey.current = e.detail === 0;
    setAsking(next);
  };
  const button = (name: string, onClick: (e: MouseEvent) => void, lands = false) => (
    <button
      key={name + asking}
      ref={lands ? (el) => void (byKey.current && el?.focus()) : undefined}
      type="button"
      // A press leaves focus in the question, for whoever stays with it.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className={quietButton}
    >
      {name}
    </button>
  );
  return (
    <div className="flex flex-wrap items-center justify-center gap-x-3 text-sm text-quiet">
      <span role="status">{asking ? "Back to the start?" : "Picking up where you left off"}</span>
      {asking ? (
        <>
          {button("Start over", (e) => !isSecondClick(e) && run.startOver())}
          {button("Stay here", ask(false), true)}
        </>
      ) : (
        button("Start over", ask(true), true)
      )}
    </div>
  );
}

/**
 * The end of a run: the score, and what comes next.
 *
 * Ending the session happens here rather than on the last card so that the
 * score shown is the one the server computed and stored. Two definitions of a
 * score — one in the UI, one in SQL — is how a dashboard starts disagreeing
 * with the screen it came from.
 */
export function ModuleDone({
  chapterId,
  mode,
  ends = false,
  finish,
  summary,
  error,
}: {
  /** Left out for a run that is of no one lesson: it goes on to the lesson you are in. */
  chapterId?: number;
  /** The sitting was to be this run and no more, so nothing is suggested after it. */
  ends?: boolean;
  mode: StudyMode | "review";
  finish: () => Promise<{ score: number | null } | null>;
  summary?: ReactNode;
  error?: unknown;
}) {
  const [result, setResult] = useState<{ score: number | null } | null | undefined>(undefined);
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

  return (
    <>
      <Stage>
        <h2 className="text-3xl font-semibold tracking-tight">Finished</h2>
        <div role="status" className="mt-3">
          {result === undefined && <p className="text-quiet">Saving…</p>}
          {result?.score != null && (
            <p>
              You got <span className="font-semibold">{Math.round(result.score * 100)}%</span> right on
              the first try.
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
        {ends ? (
          <MainLink to="/" name="Done" />
        ) : mode === "review" || chapterId === undefined ? (
          <NextLinks back={{ to: "/", name: "Back to Today" }} />
        ) : (
          <LessonLinks here={{ lessonId: chapterId, mode }} />
        )}
      </Dock>
    </>
  );
}

/**
 * The way on from a finished run, and the way back. The last step of a lesson
 * leads to the next lesson's own page, which says what that one is for.
 */
function NextLinks({ here, back }: { here?: Here; back: { to: string; name: string } }) {
  const { next, error } = useUpNext(here);
  if (next === undefined && !error) return null;
  const same = !here || next?.lesson.id === here.lessonId;
  const on = next && {
    to: same ? stepPath(next) : `/chapters/${next.lesson.id}`,
    name: same ? `Next: ${next.spec.name}` : `Next: ${lessonName(next.lesson)}`,
  };
  return (
    <>
      <MainLink {...(on ?? back)} />
      {on && (
        <Link to={back.to} className={quietButton}>
          {back.name}
        </Link>
      )}
    </>
  );
}

/** What went wrong in a run, listed under its score to go over once more. */
export function GoOver({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mt-8 w-[calc(100vw-3rem)] max-w-md text-left text-ink">
      <h3 className="font-semibold">{title}</h3>
      <ul className="mt-2 border-t border-line">{children}</ul>
    </div>
  );
}

/** What a module that is all sound says where nothing can speak Korean. */
export const NO_VOICE =
  "This step needs a Korean voice, and there isn\u2019t one here right now. The rest of the lesson works without it.";

/** The way on from a step of a lesson, whether it was finished or left for later. */
export function LessonLinks({ here }: { here: Here }) {
  return (
    <NextLinks here={here} back={{ to: `/chapters/${here.lessonId}`, name: "Back to lesson" }} />
  );
}

/**
 * The main button of a finish screen, focused as it appears, so finishing one
 * run and starting the next is Enter, Enter from the keyboard.
 */
function MainLink({ to, name }: { to: string; name: string }) {
  const step = useStep<HTMLAnchorElement>({ top: true });
  return (
    <Link
      {...step}
      onClick={(e) => isSecondClick(e) && e.preventDefault()}
      to={to}
      className={mainButton}
    >
      {name}
    </Link>
  );
}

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
        <ErrorBox error={error} title="This lesson couldn’t be loaded" />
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
  return (
    <TaughtUpTo lesson={chapterId}>
      <Sitting wide={wide}>{children}</Sitting>
    </TaughtUpTo>
  );
}

/**
 * Speaks Korean text, through the sidecar or the browser's own voice.
 *
 * Renders nothing when neither can speak, so a page of words does not fill
 * with dead buttons, nor for a text with nothing to say in it. If one play still
 * fails, the button says so and can be tried again.
 */
export function SpeakButton({
  text,
  label,
  named = false,
}: {
  text: string;
  label?: ReactNode;
  /** Whether the label is there to be seen, beside the icon. */
  named?: boolean;
}) {
  const speech = useSpeech();
  const [failed, setFailed] = useState(false);
  if (!text || !speech.known || !speech.available) return null;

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
      className={`inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full align-middle transition-colors hover:bg-soft active:bg-bar ${named ? "-mx-3 px-3" : "w-11"} ${failed ? "text-edge" : ""}`}
    >
      <Icon d={PLAY} />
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
