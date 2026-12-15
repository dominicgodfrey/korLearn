import { useCallback, useRef, useState } from "react";

import { api, type AttemptInput, type SessionMode } from "./api";

/**
 * Normalize a typed answer before comparing it.
 *
 * Unicode NFC first and always: Hangul has composed and decomposed forms that
 * look identical and compare unequal, and a Korean IME does not always agree
 * with a seed file about which to emit. Then the differences that are not
 * mistakes — surrounding space, doubled space, a trailing full stop the prompt
 * did not ask for.
 */
export function normalize(text: string): string {
  return text
    .normalize("NFC")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[.!?﹒。．！？]+$/u, "")
    .trim();
}

/** Whether a typed answer matches any accepted answer. */
export function isCorrect(typed: string, accepted: string[]): boolean {
  const got = normalize(typed);
  return got !== "" && accepted.some((a) => normalize(a) === got);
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
 * Pick `count` wrong options for a multiple-choice question.
 *
 * `pool` must already be scoped to the unlocked lexicon — a distractor from a
 * later chapter teaches that chapter. Duplicates of the answer are removed
 * rather than merely skipped: two identical options make the question
 * unanswerable, and Korean glosses repeat across a chapter more than you would
 * expect ("student" and "college student" both gloss to something similar).
 */
export function distractors(answer: string, pool: string[], count: number): string[] {
  const unique = [...new Set(pool.map(normalize))].filter((o) => o !== normalize(answer));
  return shuffle(unique).slice(0, count);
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
      starting.current = api.startSession(chapterId, mode).then((r) => {
        id.current = r.id;
        setSessionId(r.id);
        return r.id;
      });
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

  const finish = useCallback(async () => {
    await chain.current;
    if (id.current === null) return null;
    try {
      return await api.endSession(id.current);
    } catch (e) {
      setError(e);
      return null;
    }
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
