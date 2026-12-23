import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, ApiError, isNotFound, type RunScope } from "./api";
import { stopAudio } from "./audio";
import { nextStep, type Here } from "./lesson";
import {
  pack,
  lineProgress,
  pickRun,
  practiceCards,
  progressByMode,
  restoreLine,
  type Key,
  type Line,
  type Mark,
  type Progress,
  type Saved,
} from "./place";
import { useSpeech } from "./speech";
import { Writer, type AnswerInput, type Server } from "./writer";

/** Whether a string contains Hangul, so it can be marked lang="ko". */
export function hasHangul(text: string): boolean {
  return /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7af]/.test(text);
}

/**
 * The lang attribute for a piece of text that may be Korean or English, such
 * as a skill title: "ko" when it holds Hangul, so it gets the Hangul font and
 * a Korean voice in a screen reader, and nothing otherwise.
 */
export function langOf(text: string): "ko" | undefined {
  return hasHangul(text) ? "ko" : undefined;
}

/** Fisher-Yates, on a copy. */
export function shuffle<T>(items: readonly T[]): T[] {
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Whether a failed request may work if it is simply sent again: the server was
 * not there to answer (a TypeError from fetch), or it answered that the fault
 * was its own. Anything else would be refused the same way every time.
 */
function mayPass(e: unknown): boolean {
  return e instanceof TypeError || (e instanceof ApiError && e.status >= 500);
}

const isEnded = (e: unknown) => e instanceof ApiError && e.status === 409;

/**
 * Writers with something not saved yet, on screen or already left. The page
 * closing hands over what they hold, and a place is not read while an answer
 * that moves it is still on its way.
 */
const unsaved = new Set<Writer>();
window.addEventListener("pagehide", () => unsaved.forEach((w) => w.flush()));
// What cannot be handed over right now would be lost with the page, so the
// browser asks before closing it.
window.addEventListener("beforeunload", (e) => {
  if ([...unsaved].some((w) => w.atRisk)) e.preventDefault();
});

/** The longest a screen waits for answers on their way before it is shown. */
const SAVE_WAIT_MS = 3000;

/**
 * Waits for answers on their way, though not for a server that is down. Those
 * it could not take a moment ago are sent again first: a run opened before they
 * land would ask them over.
 */
async function saved(): Promise<void> {
  const writes = Promise.all([...unsaved].map((w) => w.hurry()));
  await Promise.race([writes, new Promise((r) => setTimeout(r, SAVE_WAIT_MS))]);
}

/** Finds the run left part way in a module or in practice, if there is one. */
export async function findRun<S>(scope: RunScope): Promise<Saved<S> | null> {
  await saved();
  const found = pickRun<S>(await api.openRuns(scope), scope.mode);
  if (!found) return null;
  if ("resume" in found) return found.resume;
  // The page closed on the last answer, before the session could end. It is a
  // finished run, so it gets its score and the next one starts fresh.
  await api.endSession(found.end).catch((e) => {
    if (!isEnded(e) && !isNotFound(e)) throw e;
  });
  return null;
}

/**
 * How many questions a practice session would ask: for one skill, or by itself.
 * It is read off the plan rather than promised. Undefined until it is known, and
 * null where there is no number to give: one left part way is a different length
 * by now.
 */
export function usePracticeSize(skill: string | undefined, enabled: boolean) {
  const speech = useSpeech();
  const { data, isError } = useQuery({
    queryKey: ["practiceCount", skill ?? "", speech.listening],
    queryFn: async () => {
      if (await findRun({ mode: "skill_practice", skill })) return null;
      return practiceCards((await api.practice(skill, speech.listening)).steps).length;
    },
    enabled: enabled && speech.known,
  });
  return isError ? null : data;
}

/** How far each module of a lesson was left, for those that can be continued. */
export function useLessonPlaces(chapterId: number, enabled: boolean) {
  return useQuery({
    queryKey: ["places", chapterId],
    queryFn: async () => {
      await saved();
      return progressByMode(await api.openRuns({ chapterId }));
    },
    enabled,
    // Never shown from memory: the run it describes may have just moved on.
    gcTime: 0,
  }).data;
}

/**
 * What to do next, and what it is worked out from. After a run, `here` is the
 * step just finished; without it, the lesson most recently studied is where
 * you are, and the words due are read too.
 */
export function useUpNext(here?: Here) {
  const lessons = useQuery({ queryKey: ["chapters"], queryFn: api.chapters });
  const speech = useSpeech();
  const voice = speech.known ? speech.listening : undefined;
  const today = useQuery({
    queryKey: ["today"],
    queryFn: async () => {
      await saved();
      const [today, runs] = await Promise.all([api.today(), api.openRuns({})]);
      return { ...today, reviewed: progressByMode(runs).get("review") };
    },
    enabled: !here,
    // As above: an answer given a moment ago changes it.
    gcTime: 0,
  });
  const from = here ?? (today.data?.lessonId ? { lessonId: today.data.lessonId } : null);
  const ready = lessons.data && (here || today.data);
  const { step, lesson } = ready ? nextStep(lessons.data, from, voice) : {};
  return {
    lessons: lessons.data,
    today: today.data,
    /** Whether a step that is all sound can be run. Undefined until it is known. */
    voice,
    /** Undefined until it is known, null when nothing is left. */
    next: step,
    /** The lesson it is in, which can be known a moment sooner. */
    lesson,
    error: (!lessons.data && lessons.error) || (!today.data && today.error) || null,
  };
}

/**
 * After a run is closed, or answers held back have landed: a page opened before
 * then read it as it was, so anything showing progress reads it again. Not what
 * the run on screen was opened from, which must stay as it was while its score is
 * shown.
 */
export function refreshProgress(qc: QueryClient) {
  return qc.invalidateQueries({
    predicate: ({ queryKey: [kind] }) => kind !== "practice" && kind !== "pickup",
  });
}

/** What a module screen needs to pick up its run: pass it to useRun. */
export interface Pickup<S> {
  saved: Saved<S> | null;
  /** Shows the run from its beginning. Key the run on `round` to make it so. */
  restart: () => void;
}

/** The run a lesson's module was left in. Wait for it before showing the run. */
export function usePickup<S>(scope: RunScope, enabled: boolean) {
  const qc = useQueryClient();
  const queryKey = ["pickup", scope.mode, scope.chapterId];
  const [round, setRound] = useState(0);
  const { data, isPending, error } = useQuery({
    queryKey,
    queryFn: () => findRun<S>(scope),
    enabled,
    // Read once as the screen opens. The run keeps its own place after that.
    staleTime: Infinity,
    gcTime: 0,
  });
  return {
    saved: data ?? null,
    isPending,
    error: data === undefined ? error : null,
    round,
    restart: () => {
      qc.setQueryData(queryKey, null);
      setRound((n) => n + 1);
    },
  };
}

/** For a screen's header: whether the run was picked up, and the way out of it. */
export interface PickedUp {
  resumed: boolean;
  /** Something has been done since, so it need not be said any more. */
  moved: boolean;
  startOver: () => void;
}

/**
 * A run: its place, and a study session that every answer and move is saved to
 * as it happens. Leaving at any point, by any door, loses nothing but what was
 * being typed.
 *
 * `first` gives the place to open at, and with it the session to go on in, or
 * null for a new one. A new session is created by the first answer: opening a
 * module and backing out should leave nothing behind.
 */
export function useRun<S>(
  scope: RunScope,
  first: () => { place: S; sessionId: number | null },
  progress: (place: S) => Progress,
  restart: () => void,
  heardFor: (place: S) => unknown = (place) => place,
) {
  const [{ place: opened, sessionId }] = useState(first);
  const [place, setPlace] = useState(opened);
  const [moved, setMoved] = useState(false);
  // A sound belongs to what it was played for: one still loading must not be
  // heard over the next question.
  useEffect(() => stopAudio, [heardFor(place)]);
  // An answer the server refused is lost for good. One it could not take, being
  // stopped or busy, is held and sent again until it goes through.
  const [lost, setLost] = useState<unknown>(null);
  const [waiting, setWaiting] = useState<unknown>(null);
  // Something had to wait since everything was last saved.
  const held = useRef(false);
  const qc = useQueryClient();
  // Which of the places from this screen each one is. See Snapshot.
  const [by] = useState(() => Math.random().toString(36).slice(2));
  const nth = useRef(0);

  const [writer] = useState(() => {
    const server: Server = {
      start: async () => (await api.startSession(scope)).id,
      attempt: api.recordAttempt,
      place: api.savePlace,
      end: api.endSession,
      mayPass,
      isEnded,
    };
    return new Writer(server, sessionId, {
      waiting: (e) => {
        setWaiting(e);
        held.current ||= e !== null;
      },
      lost: setLost,
    });
  });

  const track = () => {
    unsaved.add(writer);
    const writes = writer.settled();
    void writes.then(() => {
      if (writer.settled() !== writes) return;
      unsaved.delete(writer);
      if (!held.current) return;
      held.current = false;
      // They arrived late, maybe after the page now open had read its figures.
      void refreshProgress(qc);
    });
  };

  const go = (next: S, answer?: AnswerInput, keeps = false) => {
    setPlace(next);
    setMoved(true);
    const snapshot = { ...pack(next, progress(next)), by, n: ++nth.current };
    if (answer) writer.record(answer, snapshot);
    else writer.move(snapshot, keeps);
    track();
  };

  return {
    place,
    /** Records an answer and moves to the place it leads to. */
    answer: (answer: AnswerInput, next: S) => go(next, answer),
    /** Moves on from something that recorded nothing. `keeps`: see Writer.move. */
    move: (next: S, keeps = false) => go(next, undefined, keeps),
    finish: useCallback(() => writer.finish(), [writer]),
    error: lost ?? waiting,
    pickedUp: {
      resumed: sessionId !== null,
      moved,
      // The old session is left open but never offered again: its answers
      // still count, and part of a run earns no score. See OpenRuns in Go.
      startOver: () => {
        writer.move(null);
        track();
        restart();
      },
    } satisfies PickedUp,
  };
}

/**
 * A run down a list, each item once: every module but Learn vocabulary, plus
 * practice and review. `extra` is whatever else the screen needs to open the run again.
 *
 * The list is settled when the run opens. Audio coming or going, or a lesson
 * reloaded, must not shift it under the question on screen.
 */
export function useLine<T, X extends object>(
  scope: RunScope,
  { saved, restart }: Pickup<Line & X>,
  live: readonly T[],
  {
    keyOf,
    extra,
    arrange = (items) => items.slice(),
    heardWith,
  }: {
    keyOf: (item: T) => Key;
    extra: X;
    /** The order for a new run. As the lesson has it, unless said otherwise. */
    arrange?: (items: readonly T[]) => T[];
    /** What a sound played here goes with, when that is on screen for longer than one item. */
    heardWith?: (item: T | undefined) => unknown;
  },
) {
  const [start] = useState(() => {
    const kept = saved && restoreLine(saved.state, live, keyOf);
    if (kept) return { ...kept, sessionId: saved.sessionId };
    return { items: arrange(live), marks: [] as Mark[], sessionId: null };
  });
  const [items, setItems] = useState(start.items);
  const [keys] = useState(() => items.map(keyOf));
  const run = useRun<Line & X>(
    scope,
    () => ({
      place: { ...extra, items: keys, marks: start.marks },
      sessionId: start.sessionId,
    }),
    lineProgress,
    restart,
    heardWith && (({ marks }) => heardWith(items[marks.length])),
  );
  const { place } = run;
  const marked = (mark: Mark) => ({ ...place, marks: [...place.marks, mark] });
  return {
    items,
    index: place.marks.length,
    /** How far along, for the count on top. */
    progress: lineProgress(place),
    marks: place.marks,
    right: place.marks.filter((m) => m === true).length,
    /**
     * Records an answer and moves on. `mark` is for when what is recorded is not
     * only about this step; `again` joins the end, to be asked later.
     */
    answer: (answer: AnswerInput, { mark = answer.correct, again }: { mark?: Mark; again?: T } = {}) => {
      const next = marked(mark);
      if (again !== undefined) {
        setItems([...items, again]);
        next.items = [...next.items, keyOf(again)];
      }
      run.answer(answer, next);
    },
    /** Moves past an item with nothing to record, keeping a mark if it has one. */
    pass: (mark: Mark = null) => run.move(marked(mark), mark !== null),
    finish: run.finish,
    error: run.error,
    pickedUp: run.pickedUp,
  };
}

/** Milliseconds since a marker, for the elapsed_ms on an attempt. */
export function useStopwatch() {
  const start = useRef(Date.now());
  return {
    reset: () => {
      start.current = Date.now();
    },
    elapsed: () => Date.now() - start.current,
  };
}
