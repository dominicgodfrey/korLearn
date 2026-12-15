import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router";

import "./index.css";
import { ChaptersPage } from "./pages/ChaptersPage";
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
  defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 1 } },
});

const router = createBrowserRouter([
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
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
