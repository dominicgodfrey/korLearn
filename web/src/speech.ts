import { useEffect } from "react";

import { mayAutoplay, speak, stopAudio, useKoreanVoice } from "./audio";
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
    known: health.known && (health.listening || voice !== "unknown"),
    sidecar: health.tts,
    available: health.tts || voice === "yes",
    /**
     * Whether what is all sound can be asked. With the voice server stopped a few
     * clips may still be there: enough for play buttons to be worth showing, and
     * not for a question that is nothing without its sound.
     */
    listening: health.listening || voice === "yes",
  };
}

/**
 * Plays a text by itself, once, as what it belongs to opens, and stops when
 * that is left. Where the browser does not allow it, the play button is there.
 */
export function useSaysItself(text: string) {
  const { available, sidecar } = useSpeech();
  useEffect(() => {
    if (text && available && mayAutoplay()) void speak(text, { sidecar });
    return stopAudio;
    // Once, as it opens: a voice that turns up later must not speak up unasked.
  }, []);
}
