import { useQuery } from "@tanstack/react-query";

import { api } from "./api";

export const healthQuery = {
  queryKey: ["health"],
  queryFn: api.health,
  // Long enough that every card does not ask again, short enough that
  // starting the sidecar mid-session is noticed on the next screen.
  staleTime: 30_000,
  retry: false,
} as const;

/**
 * Which optional services are up. `known` is false until the first answer, so
 * a caller can hold back UI that would otherwise appear and then vanish. A
 * missing field (older binary) or a failed health check reads as "up": the
 * feature then degrades on its own first failure instead.
 */
export function useHealth() {
  // isFetched, not isPending: after a failed check every new caller starts
  // another and would be pending again, taking the screen back to "Loading…".
  const { data, isFetched } = useQuery(healthQuery);
  return {
    known: isFetched,
    grader: data?.grader !== false,
    tts: data?.tts !== false,
    listening: (data?.listening ?? data?.tts) !== false,
  };
}
