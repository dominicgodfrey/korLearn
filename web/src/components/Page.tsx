import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type ReactNode } from "react";
import { isRouteErrorResponse, Link, NavLink, useRouteError } from "react-router";

import { api } from "../api";
import { isSecondClick, useStep } from "../step";

/**
 * The two button styles the app uses, written once. Primary is the one thing
 * a screen wants you to do next; secondary is every alternative to it. The
 * tall variants are for the big grade buttons under a flashcard. Padding is
 * baked into each rather than overridden by the caller, because Tailwind
 * resolves two conflicting classes by stylesheet order, not class order.
 */
const primaryLook =
  "inline-flex items-center justify-center gap-1 rounded-md bg-stone-800 text-sm font-medium text-white transition-colors hover:bg-stone-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-stone-200 dark:text-stone-900 dark:hover:bg-white";
const secondaryLook =
  "inline-flex items-center justify-center gap-1 rounded-md border border-stone-300 text-sm transition-colors hover:border-stone-500 dark:border-stone-700 dark:hover:border-stone-500";

export const primaryButton = `${primaryLook} px-4 py-2`;
export const secondaryButton = `${secondaryLook} px-4 py-2`;
export const primaryButtonTall = `${primaryLook} px-4 py-3`;
export const secondaryButtonTall = `${secondaryLook} px-4 py-3`;

/**
 * The primary button that moves a run along, focused as it appears. See
 * useStep for what counts as a press and what `top` means.
 */
export function StepButton({
  onStep,
  top,
  describedBy,
  className = "",
  children,
}: {
  /** Leave out for a submit button, whose form does the work. */
  onStep?: () => void;
  top?: boolean;
  /** Id of what to read out with the button, when focus skips past it. */
  describedBy?: string;
  className?: string;
  children: ReactNode;
}) {
  const step = useStep<HTMLButtonElement>({ top });
  return (
    <button
      {...step}
      type={onStep ? "button" : "submit"}
      aria-describedby={describedBy}
      onClick={(e) => {
        if (isSecondClick(e)) e.preventDefault();
        else onStep?.();
      }}
      className={`${primaryButton} ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * Text that mixes the two languages, with each run of Hangul marked Korean:
 * the marking is what gives it the Hangul font and a Korean voice.
 */
export function Mixed({ children }: { children: string }) {
  return children
    .split(/((?:~|-)?[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]+(?:[/ ][\u3130-\u318f\uac00-\ud7af]+)*)/)
    .map((part, i) =>
      i % 2 === 1 ? (
        <span key={i} lang="ko">
          {part}
        </span>
      ) : (
        part
      ),
    );
}

/**
 * A typed-answer field. It goes read-only, not disabled, once answered, so
 * focus stays put; the tint is what says it is locked.
 */
export const textField =
  "w-full rounded-md border border-stone-400 bg-white px-4 py-3 transition-colors focus:border-stone-600 read-only:bg-stone-100 read-only:text-stone-700 dark:border-stone-600 dark:bg-stone-900 dark:focus:border-stone-400 dark:read-only:bg-stone-800 dark:read-only:text-stone-200";

/** The small uppercase label above a prompt, a section or a card. */
export const eyebrow = "text-xs uppercase tracking-wide text-stone-500 dark:text-stone-400";

const navClass = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? "text-stone-900 dark:text-stone-100"
    : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200";

/**
 * The shell every screen sits in: a header that gets you anywhere, and a
 * column. `wide` drops the reading-width limit for screens that draw graphs.
 */
export function Page({
  title,
  children,
  wide = false,
}: {
  title?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      {title !== undefined && <DocTitle page={title} />}
      <header className="border-b border-stone-200 dark:border-stone-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-baseline gap-x-4 gap-y-1 px-6 sm:gap-x-5 py-4">
          <Link to="/" className="text-lg font-semibold tracking-tight">
            korLearn
          </Link>
          <nav aria-label="Main" className="ml-auto flex gap-3 text-sm sm:gap-5">
            <NavLink to="/" end className={navClass}>
              Lessons
            </NavLink>
            <NavLink to="/skills" className={navClass}>
              Skills
            </NavLink>
            <NavLink to="/practice" className={navClass}>
              Practice
            </NavLink>
            <NavLink to="/progress" className={navClass}>
              Progress
            </NavLink>
          </nav>
        </div>
      </header>
      {/* One header width everywhere, so the logo never jumps between pages;
          reading pages keep a narrow column under it. */}
      <main className="mx-auto max-w-6xl px-6 py-8">
        <div className={wide ? "" : "max-w-3xl"}>{children}</div>
      </main>
    </div>
  );
}

/**
 * The browser tab's title for the current screen. React 19 hoists this into
 * <head> ahead of the static one in index.html, so the screen's own wins.
 * An empty page name means the home screen: just "korLearn".
 */
export function DocTitle({ page }: { page?: string }) {
  return <title>{page ? `${page} · korLearn` : "korLearn"}</title>;
}

/** The way back from a screen to its chapter, top right of the header row. */
export function BackLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="shrink-0 text-sm text-stone-500 hover:underline dark:text-stone-400">
      <span aria-hidden="true">← </span>
      {children}
    </Link>
  );
}

export function Loading({ what }: { what?: string }) {
  return (
    <p role="status" className="text-sm text-stone-500 dark:text-stone-400">
      Loading{what ? ` ${what}` : ""}…
    </p>
  );
}

/**
 * A request that failed: a headline saying what it means for you, and the
 * server's own message as the detail — those are short and written for
 * people ("could not list chapters"). A request that never reached the server
 * gets a line saying so instead of the browser's "Failed to fetch".
 */
export function ErrorBox({ error, title }: { error: unknown; title?: string }) {
  const unreachable = error instanceof TypeError;
  const qc = useQueryClient();
  // What failed for want of a server is asked again as soon as there is one, so
  // nobody is told to reload: that would throw away answers waiting to be sent.
  useEffect(() => {
    if (!unreachable) return;
    const timer = window.setInterval(() => {
      api.health().then(
        () => void qc.refetchQueries({ predicate: (q) => q.state.status === "error" }),
        () => {},
      );
    }, 2000);
    return () => window.clearInterval(timer);
  }, [unreachable, qc]);

  const detail =
    unreachable
      ? "korLearn isn't responding. Check that it's still running."
      : error instanceof Error
        ? error.message
        : String(error);
  return (
    <div
      role="alert"
      className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
    >
      <p className="font-medium">{title ?? "Something went wrong"}</p>
      <p className="mt-0.5">{detail}</p>
    </div>
  );
}

/** An answer that has not reached the server, or never will. */
export function SaveError({ error, className }: { error: unknown; className?: string }) {
  if (error == null) return null;
  return (
    <div className={className}>
      <ErrorBox error={error} title="Some answers may not have been saved" />
    </div>
  );
}

/**
 * The calm version of "that does not exist": what was missing, and the way
 * back to somewhere that does. Used for unknown routes and unknown chapters.
 */
export function NotFound({ what = "page" }: { what?: "page" | "lesson" }) {
  const heading = what === "lesson" ? "Lesson not found" : "Page not found";
  return (
    <div>
      <DocTitle page={heading} />
      <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
      <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
        {what === "lesson"
          ? "There's no lesson at this address."
          : "There's nothing at this address."}
      </p>
      <Link to="/" className={`${primaryButton} mt-5`}>
        Back to lessons
      </Link>
    </div>
  );
}

/** A whole screen for an unknown route. */
export function NotFoundPage() {
  return (
    <Page>
      <NotFound />
    </Page>
  );
}

/**
 * What the router shows when a screen throws while rendering, in place of
 * React Router's developer page. Same shell, same way home.
 */
export function RouteErrorPage() {
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return (
    <Page title="Something went wrong">
      <h1 className="text-2xl font-semibold tracking-tight">Something went wrong</h1>
      <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
        This screen hit an unexpected problem. Reloading usually fixes it.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={() => window.location.reload()} className={primaryButton}>
          Reload
        </button>
        <Link to="/" className={secondaryButton}>
          Back to lessons
        </Link>
      </div>
    </Page>
  );
}

/** Valid chapter ids are positive integers; anything else is not found. */
export function isChapterId(id: number): boolean {
  return Number.isInteger(id) && id > 0;
}
