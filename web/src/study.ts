import { useCallback, useRef, useState } from "react";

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
 */
export function useSession(chapterId: number | null, mode: SessionMode) {
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Refs as well as state: two attempts recorded in the same tick would both
  // read a null id from a stale closure and each create a session.
  const starting = useRef<Promise<number> | null>(null);
  const id = useRef<number | null>(null);

  // Every write goes on the end of this chain, so attempts reach the server in
  // the order they were made and the last one has landed before the session
  // ends. Firing them in parallel loses the final answer to a race with
  // endSession, and scrambles the row ids that MIN(id) reads as "first try".
  const chain = useRef<Promise<unknown>>(Promise.resolve());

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
      chain.current = chain.current
        .then(async () => {
          const sid = await ensure();
          await api.recordAttempt({ ...attempt, sessionId: sid });
        })
        // A lost attempt must not interrupt studying, and must not poison the
        // chain for the answers after it. It is reported on the done screen.
        .catch((e) => setError(e));
      return chain.current;
    },
    [ensure],
  );

  // Ending is idempotent: the done screen may ask twice (StrictMode runs its
  // effect twice in development), and a second endSession would be refused
  // with 409 and reported as a failure of a session that ended fine.
  const finishing = useRef<Promise<{ score: number | null } | null> | null>(null);

  const finish = useCallback(() => {
    if (!finishing.current) {
      finishing.current = (async () => {
        await chain.current;
        if (id.current === null) return null;
        try {
          return await api.endSession(id.current);
        } catch (e) {
          // Already ended means the answers are saved; only the score is not
          // in hand. That is a success, not something to show in red.
          if (e instanceof ApiError && e.status === 409) return { score: null };
          setError(e);
          return null;
        }
      })();
    }
    return finishing.current;
  }, []);

  return { sessionId, record, finish, error };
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
