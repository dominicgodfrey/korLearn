import { StrictMode, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createBrowserRouter,
  Outlet,
  RouterProvider,
  ScrollRestoration,
  useLocation,
} from "react-router";

import "./index.css";
import { stopAudio } from "./audio";
import { NotFoundPage, Page, RouteErrorPage } from "./components/Page";
import { keepFocusOnDoubleClick } from "./step";
import { healthQuery } from "./health";
import { ChaptersPage } from "./pages/ChaptersPage";
import { TodayPage } from "./pages/TodayPage";
import { ReviewPage } from "./pages/ReviewPage";
import { isNotFound } from "./api";
import { ChapterPage } from "./pages/ChapterPage";
import { VocabListPage } from "./pages/VocabListPage";
import { FlashcardsPage } from "./pages/FlashcardsPage";
import { LearnPage } from "./pages/LearnPage";
import { GrammarPage } from "./pages/GrammarPage";
import { ListenPage } from "./pages/ListenPage";
import { PracticePage } from "./pages/PracticePage";

keepFocusOnDoubleClick();

// Content is rebuilt from seed files on startup and never changes while the
// app is open, so refetching on window focus is pure noise here.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      // The server is this same machine. By default a query waits for the
      // network to come back, so losing Wi-Fi left every new screen on
      // "Loading…" with the app running fine beside it.
      networkMode: "always",
      // A missing chapter will still be missing a second later; only retry
      // what might be transient, so "not found" shows at once.
      retry: (failures, error) => !isNotFound(error) && failures < 1,
    },
  },
});

// Asked once up front, so speaker buttons and the grading fallback know which
// background services are up before the first screen that needs them.
void queryClient.prefetchQuery(healthQuery);

/**
 * Moving to another screen puts focus on its heading, so a screen reader says
 * where you are and Tab continues from there instead of from the logo. A
 * screen that takes focus itself, or a key pressed meanwhile, wins.
 */
function useHeadingFocus(pathname: string) {
  const opened = useRef(pathname);
  useEffect(() => {
    if (opened.current === pathname) return;
    opened.current = pathname;
    const giveUp = Date.now() + 10_000;
    let frame = requestAnimationFrame(function look() {
      if (document.activeElement !== document.body) return;
      const heading = document.querySelector("h1");
      if (heading) {
        heading.tabIndex = -1;
        heading.style.outline = "none";
        heading.focus({ preventScroll: true });
      } else if (Date.now() < giveUp) {
        frame = requestAnimationFrame(look);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
}

/** What every screen shares: a fresh start at the top, and silence. */
function Screen() {
  const { pathname } = useLocation();
  // A passage still being read must not follow you to the next screen.
  useEffect(() => stopAudio, [pathname]);
  useHeadingFocus(pathname);
  return (
    <>
      <ScrollRestoration />
      {/* Keyed, so jumping through the browser's history from one lesson's
          run to another's starts that run rather than carrying this one over. */}
      <Outlet key={pathname} />
    </>
  );
}

// Every route sits under one pathless parent so a screen that throws, or an
// address that matches nothing, still renders inside the app's own shell. Screens
// not needed to get going are fetched when opened, not with the first one.
const router = createBrowserRouter([
  {
    element: <Screen />,
    errorElement: <RouteErrorPage />,
    hydrateFallbackElement: <Page>{null}</Page>,
    children: [
      { path: "/", element: <TodayPage /> },
      { path: "/lessons", element: <ChaptersPage /> },
      {
        path: "/progress",
        lazy: async () => ({ Component: (await import("./pages/DashboardPage")).DashboardPage }),
      },
      {
        path: "/skills",
        lazy: async () => ({ Component: (await import("./pages/SkillsPage")).SkillsPage }),
      },
      { path: "/practice", element: <PracticePage /> },
      { path: "/review", element: <ReviewPage /> },
      { path: "/chapters/:id", element: <ChapterPage /> },
      { path: "/chapters/:id/words", element: <VocabListPage /> },
      { path: "/chapters/:id/listen", element: <ListenPage /> },
      { path: "/chapters/:id/flashcards", element: <FlashcardsPage /> },
      { path: "/chapters/:id/learn", element: <LearnPage /> },
      { path: "/chapters/:id/grammar", element: <GrammarPage /> },
      {
        path: "/chapters/:id/speak",
        lazy: async () => ({ Component: (await import("./pages/SpeakPage")).SpeakPage }),
      },
      {
        path: "/chapters/:id/comprehension",
        lazy: async () => ({ Component: (await import("./pages/ComprehensionPage")).ComprehensionPage }),
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
