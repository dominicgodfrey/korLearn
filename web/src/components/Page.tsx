import { useQueryClient } from "@tanstack/react-query";
import { useEffect, type CSSProperties, type ReactNode } from "react";
import { isRouteErrorResponse, Link, useLocation, useRouteError } from "react-router";

import { api } from "../api";
import { titleParts } from "../explain";
import { isSecondClick, useStep } from "../step";

/**
 * The button styles the app uses, written once. Primary is the one thing a
 * screen wants you to do next, and a screen has at most one; secondary is an
 * alternative of the same weight; a text button is a quieter way out. All of
 * them are at least 44px to a thumb.
 */
const look =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const primaryLook = `${look} bg-action font-semibold text-white hover:bg-action-down active:bg-action-down`;
const secondaryLook = `${look} border border-edge hover:border-ink active:bg-soft`;

/** The screen's next step, as wide as its column on a phone. */
export const mainButton = `${primaryLook} min-h-14 w-full px-6 text-lg sm:w-80`;
export const primaryButton = `${primaryLook} px-5`;
export const secondaryButton = `${secondaryLook} px-5`;
/** For the choice that is there but not suggested. Reads as a link. */
export const quietButton =
  "inline-flex min-h-11 items-center justify-center gap-2 px-1 underline decoration-bar decoration-1 underline-offset-[5px] transition-colors hover:decoration-ink";
export const primaryButtonTall = `${primaryLook} min-h-14 px-4`;
export const secondaryButtonTall = `${secondaryLook} min-h-14 px-4`;

/**
 * The primary button that moves a run along, focused as it appears. See
 * useStep for what counts as a press and what `top` means.
 */
export function StepButton({
  onStep,
  top,
  describedBy,
  className = mainButton,
  children,
}: {
  /** Leave out for a submit button, whose form does the work. */
  onStep?: () => void;
  top?: boolean;
  /** Id of what to read out with the button, when focus skips past it. */
  describedBy?: string;
  /** How it looks: the main button unless said otherwise. */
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
      className={className}
    >
      {children}
    </button>
  );
}

/**
 * Text that mixes the two languages, with each run of Hangul marked Korean:
 * the marking is what gives it the Hangul font and a Korean voice. With no
 * Latin letters in it the whole text is Korean, its figures and stops too.
 */
export function Mixed({ children }: { children: string }) {
  if (!/[a-z]/i.test(children) && /[\u3130-\u318f\uac00-\ud7af]/.test(children)) {
    return <span lang="ko">{children}</span>;
  }
  return children
    .split(/((?:~|-)?[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]+(?:[/ ][\u3130-\u318f\uac00-\ud7af]+)*)/)
    .map((part, i) =>
      i % 2 === 1 ? (
        // 은/는 is one thing, and would otherwise break after the slash.
        <span key={i} lang="ko" className={/^\S{1,8}$/.test(part) ? "whitespace-nowrap" : undefined}>
          {part}
        </span>
      ) : (
        part
      ),
    );
}

/**
 * The Korean a screen is about, as large as fits. A syllable is one em wide
 * and anything else in it, a space or a letter, about half that.
 */
export function BigKorean({ children, className = "" }: { children: string; className?: string }) {
  const ems = [...children].reduce((n, c) => n + (/[\u3130-\u318f\uac00-\ud7af]/.test(c) ? 1 : 0.55), 0);
  return (
    <span
      lang="ko"
      style={{ "--ems": ems } as CSSProperties}
      className={`text-fit block font-medium tracking-tight ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * The title of a pattern or a skill, its Korean as big as it fits. One named
 * only in English is a heading.
 */
export function PatternTitle({ title }: { title: string }) {
  const { name, korean, meaning } = titleParts(title);
  if (!korean) {
    return (
      <span className="block text-phrase font-semibold leading-tight tracking-tight">
        <Mixed>{name}</Mixed>
      </span>
    );
  }
  return (
    <>
      {name && <span className="mb-2 block text-xl font-semibold">{name}</span>}
      <BigKorean>{korean}</BigKorean>
      {meaning && <span className="mt-1 block text-xl">{meaning}</span>}
    </>
  );
}

/** The small uppercase label above a prompt, a section or a card. */
export const eyebrow = "text-xs uppercase tracking-wide text-quiet";

const navClass = (here: boolean) =>
  `flex min-h-11 items-center px-3 ${here ? "font-semibold text-ink" : "text-quiet hover:text-ink"}`;

/** The three places to be, each with the addresses that belong to it. */
const NAV = [
  { to: "/", name: "Today", under: [] },
  { to: "/lessons", name: "Lessons", under: ["/chapters/"] },
  { to: "/progress", name: "Progress", under: [] },
];

/**
 * The shell for screens you look around in: three places to be, and one
 * column. `wide` drops the reading-width limit for screens that draw graphs.
 * A run has a shell of its own with no menu; see Sitting.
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
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-dvh flex-col">
      {title !== undefined && <DocTitle page={title} />}
      <header>
        <nav
          aria-label="Main"
          className="flex h-14 items-center justify-center gap-3 sm:h-[4.5rem]"
        >
          {NAV.map(({ to, name, under }) => {
            const here = pathname === to || under.some((u) => pathname.startsWith(u));
            return (
              <Link key={to} to={to} aria-current={here ? "page" : undefined} className={navClass(here)}>
                <span className={`border-b-2 py-1 ${here ? "border-ink" : "border-transparent"}`}>
                  {name}
                </span>
              </Link>
            );
          })}
        </nav>
      </header>
      <main
        className={`mx-auto flex w-full grow flex-col px-6 pb-12 pt-4 ${wide ? "max-w-6xl" : "max-w-[38rem]"}`}
      >
        {children}
      </main>
    </div>
  );
}

/**
 * The shell for a run: no menu, only what is being asked. Its one line on top
 * is the way out and how far along you are; the rest is a Stage and a Dock.
 * `wide` is for a run with something to read beside the question.
 */
export function Sitting({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <main
      className={`mx-auto flex min-h-dvh w-full flex-col px-6 ${wide ? "max-w-[38rem] lg:max-w-[68rem]" : "max-w-[38rem]"}`}
    >
      {children}
    </main>
  );
}

/**
 * What a run is asking, set where the eye already is: a little above the
 * middle, and in the same place from one question to the next. The cue is the
 * line over it, such as the English to be put into Korean.
 */
export function Stage({
  cue,
  high = false,
  children,
}: {
  cue?: ReactNode;
  /** Starts at the top, for something to read or when a keyboard needs the room. */
  high?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`arrive flex grow flex-col items-center text-center sm:grow-0 ${high ? "pt-2 sm:pt-4" : "pt-[min(18dvh,28dvh_-_5.5rem)]"}`}>
      {cue !== undefined && <div className="mb-3 text-[1.625rem] font-medium leading-tight">{cue}</div>}
      {children}
    </div>
  );
}

/**
 * What to press, always in the same place: the bottom edge on a phone, where a
 * thumb is, and right under the question on a computer, where the eye is.
 */
export function Dock({
  onPage = false,
  children,
}: {
  /** On a Page rather than in a run: past its bottom padding, and after whatever follows. */
  onPage?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      data-dock
      // --covered is how much of the screen a phone's own keyboard is over.
      className={`sticky bottom-[var(--covered,0px)] mt-auto flex flex-col items-center gap-2 bg-paper pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:static sm:mt-8 ${onPage ? "max-sm:order-last max-sm:-mb-12" : "sm:mb-16"}`}
    >
      {children}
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
    <Link to={to} className="shrink-0 text-sm text-quiet hover:underline">
      <span aria-hidden="true">← </span>
      {children}
    </Link>
  );
}

export function Loading({ what }: { what?: string }) {
  return (
    <p role="status" className="text-sm text-quiet">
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
      className="rounded-md border border-bad bg-bad-soft px-4 py-3 text-sm text-bad"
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
      <p className="mt-2 text-sm text-quiet">
        {what === "lesson"
          ? "There's no lesson at this address."
          : "There's nothing at this address."}
      </p>
      <Link to="/lessons" className={`${primaryButton} mt-5`}>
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
      <p className="mt-2 text-sm text-quiet">
        This screen hit an unexpected problem. Reloading usually fixes it.
      </p>
      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" onClick={() => window.location.reload()} className={primaryButton}>
          Reload
        </button>
        <Link to="/lessons" className={secondaryButton}>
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
