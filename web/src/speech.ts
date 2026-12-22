import { useKoreanVoice } from "./audio";
import { useHealth } from "./health";

/**
 * Whether Korean can be played at all, and through what. `known` is false
 * until the health check answers, so speaker buttons do not appear and then
 * vanish.
 */
export function useSpeech() {
  const health = useHealth();
  const voice = useKoreanVoice();
  return {
    known: health.known && (health.tts || voice !== "unknown"),
    sidecar: health.tts,
    available: health.tts || voice === "yes",
  };
}
