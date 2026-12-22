import { StrictMode, useEffect } from "react";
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
import { NotFoundPage, RouteErrorPage } from "./components/Page";
import { healthQuery } from "./health";
import { ChaptersPage } from "./pages/ChaptersPage";
import { isNotFound } from "./api";
import { DashboardPage } from "./pages/DashboardPage";
import { ChapterPage } from "./pages/ChapterPage";
import { VocabListPage } from "./pages/VocabListPage";
import { FlashcardsPage } from "./pages/FlashcardsPage";
import { LearnPage } from "./pages/LearnPage";
import { GrammarPage } from "./pages/GrammarPage";
import { ComprehensionPage } from "./pages/ComprehensionPage";
import { SkillsPage } from "./pages/SkillsPage";
import { PracticePage } from "./pages/PracticePage";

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

/** What every screen shares: a fresh start at the top, and silence. */
function Screen() {
  const { pathname } = useLocation();
  // A passage still being read must not follow you to the next screen.
  useEffect(() => stopAudio, [pathname]);
  return (
    <>
      <ScrollRestoration />
      <Outlet />
    </>
  );
}

// Every route sits under one pathless parent so a screen that throws, or an
// address that matches nothing, still renders inside the app's own shell.
const router = createBrowserRouter([
  {
    element: <Screen />,
    errorElement: <RouteErrorPage />,
    children: [
      { path: "/", element: <ChaptersPage /> },
      { path: "/progress", element: <DashboardPage /> },
      { path: "/skills", element: <SkillsPage /> },
      { path: "/practice", element: <PracticePage /> },
      { path: "/chapters/:id", element: <ChapterPage /> },
      { path: "/chapters/:id/words", element: <VocabListPage /> },
      { path: "/chapters/:id/flashcards", element: <FlashcardsPage /> },
      { path: "/chapters/:id/learn", element: <LearnPage /> },
      { path: "/chapters/:id/grammar", element: <GrammarPage /> },
      { path: "/chapters/:id/comprehension", element: <ComprehensionPage /> },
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
