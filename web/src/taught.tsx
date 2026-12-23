import { useQueries, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { api, type LexiconWord } from "./api";
import { allKeys, strokes } from "./hangul";
import { furthest } from "./lesson";
import { teachesLetters } from "./modules";

/** What has been taught by the lesson a run is of. */
interface Taught {
  words: LexiconWord[];
  /** The letters, as the keys that type them. Null once that is all of them. */
  letters: ReadonlySet<string> | null;
  /**
   * False until it is known, or cannot be. Until then, and then, it reads as no
   * words and every letter.
   */
  ready: boolean;
}

const UpToHere = createContext<Taught>({ words: [], letters: null, ready: false });

export const useTaught = () => useContext(UpToHere);

/**
 * Works out what has been taught, for every question inside it. This is the one
 * place that does. `lesson` is left out for a run that is of no one lesson, and
 * then it is the furthest one reached.
 *
 * Letters are only counted in the lessons that teach them. Whoever is in any
 * other lesson can read, whether they learned it here or not.
 */
export function TaughtUpTo({ lesson, children }: { lesson?: number; children: ReactNode }) {
  const { data: lessons, isError: unknown } = useQuery({ queryKey: ["chapters"], queryFn: api.chapters });
  const last = useQuery({
    queryKey: ["last-lesson"],
    queryFn: async () => (await api.today()).lessonId,
    enabled: lesson === undefined,
    gcTime: 0,
  }).data;
  const here = lessons?.find((l) => l.id === lesson) ?? furthest(lessons ?? [], last ?? null);

  const lexicon = useQuery({
    queryKey: ["lexicon", here?.id],
    queryFn: () => api.lexicon(here!.id),
    enabled: !!here,
  });
  const charts = useQueries({
    queries: (here && teachesLetters(here.counts) ? lessons! : [])
      .filter((l) => l.position <= here!.position && teachesLetters(l.counts))
      .map(({ id }) => ({ queryKey: ["chapter", id], queryFn: () => api.chapter(id) })),
    combine: (all) => ({
      ready: all.every((q) => !q.isPending),
      figures: all.every((q) => q.data) ? all.flatMap((q) => q.data!.figures) : [],
    }),
  });

  const set = lexicon.data;
  const ready = here ? !lexicon.isPending && charts.ready : unknown;
  const taught = useMemo<Taught>(() => {
    if (!set || charts.figures.length === 0) return { words: set?.words ?? [], letters: null, ready };
    const text = [
      ...charts.figures.map((f) => JSON.stringify(f.data)),
      ...set.words.map((w) => w.korean),
      ...set.grammar.map((g) => g.title),
    ].join("");
    const letters = new Set(strokes(text));
    return { words: set.words, letters: allKeys.every((k) => letters.has(k)) ? null : letters, ready };
  }, [set, charts, ready]);

  return <UpToHere value={taught}>{children}</UpToHere>;
}
