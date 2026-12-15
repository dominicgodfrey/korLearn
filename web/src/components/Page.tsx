import type { ReactNode } from "react";
import { Link, NavLink } from "react-router";

const navClass = ({ isActive }: { isActive: boolean }) =>
  isActive
    ? "text-stone-900 dark:text-stone-100"
    : "text-stone-500 hover:text-stone-800 dark:hover:text-stone-200";

/** The shell every screen sits in: a header that gets you anywhere, and a column. */
export function Page({ children, wide = false }: { children: ReactNode; wide?: boolean }) {
  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <header className="border-b border-stone-200 dark:border-stone-800">
        <div className="mx-auto flex max-w-6xl items-baseline gap-5 px-6 py-4">
          <Link to="/" className="text-lg font-semibold tracking-tight">
            korLearn
          </Link>
          <nav className="ml-auto flex gap-5 text-sm">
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

export function Loading({ what }: { what: string }) {
  return <p className="text-sm text-stone-500">Loading {what}…</p>;
}

/**
 * Errors show the server's message rather than a generic apology. This is a
 * single-user localhost tool and the user is the developer: "no such chapter"
 * is more useful than "something went wrong".
 */
export function ErrorBox({ error }: { error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className="rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
      {message}
    </div>
  );
}
