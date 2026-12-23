import { useSyncExternalStore } from "react";

import { api } from "./api";

/**
 * Everything that makes a sound goes through here, so there is only ever one
 * sound: starting another, or leaving the screen, stops the one playing.
 */
let stopCurrent: (() => void) | null = null;

/** Stops whatever is playing. */
export function stopAudio() {
  stopCurrent?.();
  stopCurrent = null;
}

/** Passes on that a sound finished, unless it was stopped or replaced first. */
function ended(stop: () => void, onEnd?: () => void) {
  if (stopCurrent !== stop) return;
  stopCurrent = null;
  onEnd?.();
}

/**
 * Whether a sound may start by itself. Browsers keep a page quiet until it has
 * been pressed once, so right after a reload the play button has to be used.
 */
export const mayAutoplay = () => navigator.userActivation?.hasBeenActive ?? false;

const synth = (): SpeechSynthesis | undefined =>
  typeof window === "undefined" ? undefined : window.speechSynthesis;

const koreanVoice = () => synth()?.getVoices().find((v) => v.lang.toLowerCase().startsWith("ko"));

// Browsers may list their voices a moment after the page loads. Until they
// do, or this long has passed, whether one speaks Korean is unknown.
const VOICE_WAIT_MS = 1000;
let waited = false;

function subscribe(onChange: () => void) {
  const s = synth();
  s?.addEventListener?.("voiceschanged", onChange);
  const timer = waited
    ? undefined
    : window.setTimeout(() => {
        waited = true;
        onChange();
      }, VOICE_WAIT_MS);
  return () => {
    s?.removeEventListener?.("voiceschanged", onChange);
    window.clearTimeout(timer);
  };
}

type VoiceState = "yes" | "no" | "unknown";

function voiceState(): VoiceState {
  const s = synth();
  if (!s) return "no";
  if (koreanVoice()) return "yes";
  // Even a list with other voices in it may still be filling up.
  return waited ? "no" : "unknown";
}

/**
 * Whether the browser itself can speak Korean. Having speech synthesis is not
 * enough: with no Korean voice installed it stays silent, or reads Hangul in
 * an English voice, and reports success either way.
 */
export function useKoreanVoice(): VoiceState {
  return useSyncExternalStore(subscribe, voiceState);
}

/** How fast a slower replay is, against the usual speed. */
const SLOW = 0.6;

/**
 * Plays Korean text: the server's clip when it can give one, otherwise the
 * browser's own Korean voice. Resolves false when neither could speak.
 *
 * `slow` is for hearing it again more slowly, at the same pitch. `onEnd` is
 * called when it has been heard to the end, and not when it is cut short.
 *
 * Pass `sidecar: false` when the health check already says the server has no
 * audio, to skip a request that would only fail. The server itself remembers
 * an unreachable sidecar and still serves its cached clips, so one failure
 * here says nothing about the next word.
 */
export function speak(
  text: string,
  {
    sidecar = true,
    slow = false,
    onEnd,
  }: { sidecar?: boolean; slow?: boolean; onEnd?: () => void } = {},
): Promise<boolean> {
  stopAudio();
  const browser = () => {
    const stop = () => synth()?.cancel();
    const s = synth();
    const voice = koreanVoice();
    if (!s || !voice) return false;
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = "ko-KR";
      u.rate = 0.85 * (slow ? SLOW : 1);
      u.voice = voice;
      u.onend = () => ended(stop, onEnd);
      s.cancel();
      s.speak(u);
    } catch {
      // A sound can start by itself as a question opens, so a browser that
      // refuses must not take the question down with it.
      return false;
    }
    stopCurrent = stop;
    return true;
  };
  if (!sidecar) return Promise.resolve(browser());

  return new Promise((resolve) => {
    const audio = new Audio(api.ttsURL(text));
    if (slow) audio.playbackRate = SLOW;
    let settled = false;
    const settle = (result: () => boolean) => {
      if (settled) return;
      settled = true;
      resolve(result());
    };
    // Settled before pausing: stopping a clip that is still loading rejects
    // its play(), which would otherwise start the browser voice in its place.
    const stop = () => {
      settle(() => true);
      audio.pause();
      // And no longer fetched: a clip nobody waits for would hold up the next.
      audio.onerror = null;
      audio.removeAttribute("src");
      audio.load();
    };
    stopCurrent = stop;
    audio.onended = () => ended(stop, onEnd);
    audio.onerror = () => settle(browser);
    audio.play().then(
      () => settle(() => true),
      () => settle(browser),
    );
  });
}

/** Plays a recording made on this page. Resolves false if it cannot be played. */
export function playClip(url: string, onEnd?: () => void): Promise<boolean> {
  stopAudio();
  const audio = new Audio(url);
  const stop = () => audio.pause();
  stopCurrent = stop;
  audio.onended = () => ended(stop, onEnd);
  return audio.play().then(
    () => true,
    // Stopped before it began is not a failure.
    () => stopCurrent !== stop,
  );
}
