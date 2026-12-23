import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";

import { stopAudio } from "./audio";
import { api, ApiError, type AttemptInput, type SessionMode } from "./api";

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
 * A study session, created lazily on the first attempt.
 *
 * Lazily on purpose: opening a module and backing out should leave nothing
 * behind, and a session created on mount would sit in the database forever as
 * an open session the resume prompt keeps offering.
 *
 * `onScreen` says which card, question or passage is showing; it changes when
 * the run moves on.
 */
export function useSession(chapterId: number | null, mode: SessionMode, onScreen: number | undefined) {
  const qc = useQueryClient();
  // A sound belongs to what it was played for: a word still loading must not
  // be spoken over the next card.
  useEffect(() => stopAudio, [onScreen]);
  const [sessionId, setSessionId] = useState<number | null>(null);
  // An answer the server refused is lost for good. One it could not take, being
  // stopped or busy, is held and sent again until it goes through.
  const [lost, setLost] = useState<unknown>(null);
  const [waiting, setWaiting] = useState<unknown>(null);
  // Refs as well as state: two attempts recorded in the same tick would both
  // read a null id from a stale closure and each create a session.
  const starting = useRef<Promise<number> | null>(null);
  const id = useRef<number | null>(null);

  // Every write goes on the end of this chain, so attempts reach the server in
  // the order they were made and the last one has landed before the session
  // ends. Firing them in parallel loses the final answer to a race with
  // endSession, and scrambles the row ids that MIN(id) reads as "first try".
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const persist = useCallback(async <T,>(send: () => Promise<T>): Promise<T> => {
    for (let tries = 0; ; tries++) {
      // Stopped, the server refuses at once. Frozen, it says nothing at all.
      const slow = window.setTimeout(() => {
        setWaiting(new TypeError("no reply"));
        warnBeforeClosing();
      }, NO_REPLY_MS);
      try {
        const result = await send();
        setWaiting(null);
        return result;
      } catch (e) {
        if (!mayPass(e)) {
          setWaiting(null);
          throw e;
        }
        setWaiting(e);
        warnBeforeClosing();
        await new Promise((r) => setTimeout(r, Math.min(500 * 2 ** tries, 4000)));
      } finally {
        window.clearTimeout(slow);
      }
    }
  }, []);

  const ensure = useCallback(() => {
    if (!starting.current) {
      starting.current = api.startSession(chapterId, mode).then(
        (r) => {
          id.current = r.id;
          setSessionId(r.id);
          return r.id;
        },
        (e) => {
          // Forget the failed start, so the next answer tries again instead of
          // being lost to the same rejection for the rest of the run.
          starting.current = null;
          throw e;
        },
      );
    }
    return starting.current;
  }, [chapterId, mode]);

  const record = useCallback(
    (attempt: Omit<AttemptInput, "sessionId">) => {
      unsent++;
      chain.current = chain.current
        .then(() =>
          // Held at the head of the chain while it is retried, so the answers
          // after it wait and the order, and with it "first try", stays true.
          persist(async () => {
            const sid = await ensure();
            await api.recordAttempt({ ...attempt, sessionId: sid });
          }),
        )
        // A lost attempt must not interrupt studying, and must not poison the
        // chain for the answers after it. It is reported on the done screen.
        .catch((e) => setLost(e))
        .finally(() => settled(qc));
      return chain.current;
    },
    [ensure, persist, qc],
  );

  // Ending is idempotent: the done screen may ask twice (StrictMode runs its
  // effect twice in development), and a second endSession would be refused
  // with 409 and reported as a failure of a session that ended fine.
  const finishing = useRef<Promise<{ score: number | null } | null> | null>(null);

  const finish = useCallback(() => {
    if (!finishing.current) {
      finishing.current = (async () => {
        await chain.current;
        const sid = id.current;
        if (sid === null) return null;
        try {
          return await persist(() => api.endSession(sid));
        } catch (e) {
          // Already ended means the answers are saved; only the score is not
          // in hand. That is a success, not something to show in red.
          if (e instanceof ApiError && e.status === 409) return { score: null };
          setLost(e);
          return null;
        }
      })();
    }
    return finishing.current;
  }, [persist]);

  return { sessionId, record, finish, error: lost ?? waiting };
}

// Answers not yet on the server live in this page only. Once one has had to
// wait, the browser asks before closing until the last of them, from whichever
// run, has been dealt with.
let unsent = 0;
const NO_REPLY_MS = 4000;
let held = false;

function askFirst(e: BeforeUnloadEvent) {
  e.preventDefault();
}

function warnBeforeClosing() {
  if (unsent === 0) return;
  held = true;
  window.addEventListener("beforeunload", askFirst);
}

function settled(qc: QueryClient) {
  unsent--;
  if (unsent > 0 || !held) return;
  held = false;
  window.removeEventListener("beforeunload", askFirst);
  // They arrived late, maybe after the page now open had read its figures.
  void refreshProgress(qc);
}

/**
 * Has every figure on screen read again after studying. All but the practice
 * plan, which must stay the one being run.
 */
export function refreshProgress(qc: QueryClient) {
  return qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "practice" });
}

/**
 * Whether a failed request may work if it is simply sent again: the server was
 * not there to answer (a TypeError from fetch), or it answered that the fault
 * was its own. Anything else would be refused the same way every time.
 */
function mayPass(e: unknown): boolean {
  return e instanceof TypeError || (e instanceof ApiError && e.status >= 500);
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
