/**
 * One take of the learner's own voice. It lives in this page's memory and
 * nowhere else: nothing here, or in what calls it, sends a recording or writes
 * one down. The microphone is asked for by each take and let go after it.
 */

/** Longer than any sentence here takes to say, even slowly. */
const MAX_MS = 8000;
/** A beginner stops to think mid-sentence; this is longer than that. */
const PAUSE_MS = 1500;
/** Below this, it is the room and not a voice. */
const FLOOR = 0.02;

/**
 * Decides when a take is over: a while after the voice stops, or at the limit.
 * Quiet is judged against the loudest moment so far, so a soft voice is not cut
 * off and a noisy room does not hold the take open. Until something has been
 * said only the limit ends it, however long the thinking takes.
 */
export function endOfTake(): (level: number, ms: number) => boolean {
  let loudest = 0;
  let lastHeard = 0;
  return (level, ms) => {
    loudest = Math.max(loudest, level);
    if (level >= Math.max(FLOOR, loudest / 5)) lastHeard = ms;
    return ms >= MAX_MS || (loudest >= FLOOR && ms - lastHeard >= PAUSE_MS);
  };
}

/** Whether this page may record at all: not over plain http, nor in every browser. */
export const canRecord = () =>
  typeof MediaRecorder !== "undefined" && navigator.mediaDevices?.getUserMedia !== undefined;

export interface Take {
  /** Ends the take and keeps it. */
  stop: () => void;
  /** Ends it and throws it away. */
  cancel: () => void;
  /** What was recorded, or null once cancelled. Rejects without a microphone. */
  clip: Promise<Blob | null>;
}

/** Starts a take. `onLevel` gets how loud it is, from 0 to 1, once it is live. */
export function startTake(onLive: () => void, onLevel: (level: number) => void): Take {
  let over: "kept" | "dropped" | null = null;
  let recorder: MediaRecorder | null = null;
  const end = (how: "kept" | "dropped") => {
    over ??= how;
    if (recorder?.state === "recording") recorder.stop();
  };

  async function run(): Promise<Blob | null> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    let closeMeter = () => {};
    try {
      // Called off while the browser was still asking.
      if (over) return null;
      recorder = new MediaRecorder(stream);
      const parts: Blob[] = [];
      recorder.ondataavailable = (e) => parts.push(e.data);
      const stopped = new Promise<void>((resolve, reject) => {
        recorder!.onstop = () => resolve();
        recorder!.onerror = () => reject(new Error("recording failed"));
      });
      recorder.start();
      onLive();
      const isOver = endOfTake();
      closeMeter = meter(stream, (level, ms) => {
        onLevel(level);
        if (isOver(level, ms)) end("kept");
      });
      await stopped;
      return (over as string | null) === "dropped" ? null : new Blob(parts, { type: recorder.mimeType });
    } finally {
      closeMeter();
      stream.getTracks().forEach((t) => t.stop());
    }
  }

  return { stop: () => end("kept"), cancel: () => end("dropped"), clip: run() };
}

/** Reads how loud a stream is, about twenty times a second. */
function meter(stream: MediaStream, onRead: (level: number, ms: number) => void): () => void {
  const from = performance.now();
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  context.createMediaStreamSource(stream).connect(analyser);
  void context.resume();
  const wave = new Float32Array(analyser.fftSize);
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(wave);
    const power = wave.reduce((sum, v) => sum + v * v, 0) / wave.length;
    onRead(Math.sqrt(power), performance.now() - from);
  }, 50);
  return () => {
    window.clearInterval(timer);
    void context.close();
  };
}
