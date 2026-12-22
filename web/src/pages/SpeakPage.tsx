import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useParams } from "react-router";

import { api } from "../api";
import { mayAutoplay, playClip, speak, stopAudio } from "../audio";
import { Icon, PLAY } from "../components/Icon";
import { ModuleDone, ModuleFrame, ModuleHeader, LessonLinks, NO_VOICE, SpeakButton } from "../components/Module";
import { useSpeech } from "../speech";
import { BigKorean, Dock, isChapterId, quietButton, Stage, StepButton } from "../components/Page";
import type { Line } from "../place";
import { canRecord, startTake, type Take } from "../recorder";
import { itemResult, sayingKey, sayings, type Saying } from "../sayable";
import { isSecondClick } from "../step";
import { useLine, usePickup, useStopwatch, type Pickup } from "../study";

const MIC = "M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21";
const STOP = "M7 7h10v10H7z";

/**
 * Listen and repeat: hear it and say it while seeing it, then say it from the
 * English, then hear the two side by side and mark yourself. There is no score
 * for pronunciation here and never will be: nothing on this machine can judge
 * it, and a made-up figure is worse than your own ear.
 */
export function SpeakPage() {
  const chapterId = Number(useParams().id);
  const enabled = isChapterId(chapterId);
  const [chapter, grammar, vocab] = useQueries({
    queries: [
      { queryKey: ["chapter", chapterId], queryFn: () => api.chapter(chapterId), enabled },
      { queryKey: ["grammar", chapterId], queryFn: () => api.grammar(chapterId), enabled },
      { queryKey: ["vocab", chapterId], queryFn: () => api.vocab(chapterId), enabled },
    ],
  });
  const speech = useSpeech();
  const runs = chapter.data?.progress.find((p) => p.mode === "speak")?.sessions ?? 0;
  const things = useMemo(
    () => (grammar.data && vocab.data ? sayings(grammar.data, vocab.data, runs) : []),
    [grammar.data, vocab.data, runs],
  );
  const pickup = usePickup<Line>({ mode: "speak", chapterId }, enabled);

  return (
    <ModuleFrame
      chapterId={chapterId}
      loading={
        chapter.isPending ||
        grammar.isPending ||
        vocab.isPending ||
        !speech.known ||
        pickup.isPending
      }
      error={
        (!chapter.data && chapter.error) ||
        (!grammar.data && grammar.error) ||
        (!vocab.data && vocab.error) ||
        pickup.error ||
        null
      }
      empty={
        things.length === 0
          ? "This lesson has nothing to say out loud yet."
          : speech.available
            ? undefined
            : NO_VOICE
      }
    >
      <Run key={pickup.round} chapterId={chapterId} things={things} pickup={pickup} />
    </ModuleFrame>
  );
}

function Run({
  chapterId,
  things,
  pickup,
}: {
  chapterId: number;
  things: Saying[];
  pickup: Pickup<Line>;
}) {
  const run = useLine({ mode: "speak", chapterId }, pickup, things, { keyOf: sayingKey, extra: {} });
  const { items, index, marks, error } = run;
  const watch = useStopwatch();
  // Once the microphone has been refused, or never was there, the run goes on
  // without it rather than asking again at every sentence.
  const [mic, setMic] = useState(canRecord);
  // Where a recording goes is said until the first one is made.
  const [recorded, setRecorded] = useState(false);
  const [cannot, setCannot] = useState(false);

  const said = marks.filter((m) => m !== null).length;
  const now = items[index];

  if (!now) {
    const again = items.filter((_, i) => marks[i] === false);
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Listen and repeat" done={items.length} total={items.length} />
        <ModuleDone
          chapterId={chapterId}
          mode="speak"
          finish={run.finish}
          error={error}
          summary={
            <>
              <p>You said {countOf(said)} out loud.</p>
              {again.length > 0 && <SayAgain items={again} />}
            </>
          }
        />
      </>
    );
  }

  if (cannot) {
    // The run is left where it is, not ended: what was said is saved, nothing
    // else is marked, and it can be picked up from the lesson.
    return (
      <>
        <ModuleHeader chapterId={chapterId} title="Listen and repeat" done={index} total={items.length} error={error} />
        <Stage>
          <h2 className="text-3xl font-semibold tracking-tight">Another time, then</h2>
          <p role="status" className="mt-3 max-w-[22em] text-balance text-quiet">
            {said > 0
              ? `You said ${countOf(said)}. The rest will be here when you can speak.`
              : "Nothing is counted against you. This will be here when you can speak."}
          </p>
        </Stage>
        <Dock>
          <LessonLinks here={{ lessonId: chapterId, mode: "speak" }} />
        </Dock>
      </>
    );
  }

  function mark(got: boolean) {
    const result = itemResult(items, marks, index, got);
    if (result === null) {
      run.pass(got);
      return;
    }
    run.answer(
      {
        itemType: now!.itemType,
        itemId: now!.itemId,
        stage: "spoken",
        correct: result,
        originalCorrect: result,
        userAnswer: "",
        elapsedMs: watch.elapsed(),
      },
      { mark: got },
    );
    watch.reset();
  }

  return (
    <>
      <ModuleHeader
        chapterId={chapterId}
        title="Listen and repeat"
        done={index}
        total={items.length}
        error={error}
        pickedUp={run.pickedUp}
      />
      <One
        key={sayingKey(now)}
        saying={now}
        mic={mic}
        onNoMic={() => setMic(false)}
        tell={!recorded}
        onRecorded={() => setRecorded(true)}
        onMark={mark}
        onCannot={() => setCannot(true)}
      />
    </>
  );
}

const countOf = (n: number) => `${n} ${n === 1 ? "thing" : "things"}`;

/** What was marked as not quite there, to hear once more before moving on. */
function SayAgain({ items }: { items: Saying[] }) {
  return (
    <div className="mt-8 w-[calc(100vw-3rem)] max-w-md text-left text-ink">
      <h3 className="font-semibold">Worth saying again</h3>
      <ul className="mt-2 border-t border-line">
        {items.map((s) => (
          <li key={sayingKey(s)} className="flex min-h-14 items-center gap-4 border-b border-line py-2">
            <div className="min-w-0 grow">
              <p lang="ko" className="text-lg">
                {s.korean}
              </p>
              <p className="text-sm text-quiet">{s.english}</p>
            </div>
            <SpeakButton text={s.korean} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Which of the sounds on screen is playing. */
type Track = "model" | "slow" | "mine";

/** One thing to say, in three steps that keep it in the same place on screen. */
function One({
  saying,
  mic,
  onNoMic,
  tell,
  onRecorded,
  onMark,
  onCannot,
}: {
  saying: Saying;
  mic: boolean;
  onNoMic: () => void;
  tell: boolean;
  onRecorded: () => void;
  onMark: (got: boolean) => void;
  onCannot: () => void;
}) {
  const [step, setStep] = useState<"hear" | "say" | "compare">("hear");
  const [playing, setPlaying] = useState<Track | null>(null);
  const [failed, setFailed] = useState(false);
  // The recording, as an address only this page can read. Letting go of the
  // address is what lets go of the recording.
  const [mine, setMine] = useState<string | null>(null);
  const { sidecar } = useSpeech();
  const first = useRef<HTMLButtonElement>(null);

  function stop() {
    stopAudio();
    setPlaying(null);
  }

  function play(track: Track, clip = mine, then?: () => void) {
    if (playing === track) return stop();
    setPlaying(track);
    setFailed(false);
    const onEnd = () => {
      setPlaying(null);
      then?.();
    };
    const started =
      track === "mine"
        ? clip
          ? playClip(clip, onEnd)
          : Promise.resolve(false)
        : speak(saying.korean, { sidecar, slow: track === "slow", onEnd });
    void started.then((ok) => {
      if (ok) return;
      setPlaying(null);
      setFailed(true);
    });
  }

  useEffect(() => {
    if (mayAutoplay()) play("model");
    return stopAudio;
    // Once, as it opens: it is keyed by what is to be said.
  }, []);

  useEffect(() => {
    return () => {
      if (mine) URL.revokeObjectURL(mine);
    };
  }, [mine]);

  function compare(clip: Blob | null) {
    const url = clip && URL.createObjectURL(clip);
    setMine(url);
    setStep("compare");
    // One after the other, without having to ask: that is the comparison.
    play("model", null, url ? () => play("mine", url) : undefined);
  }

  function again(to: "hear" | "say") {
    stop();
    setMine(null);
    setStep(to);
    if (to === "hear") play("model");
  }

  useEffect(() => {
    if (step === "compare") first.current?.focus({ preventScroll: true });
  }, [step]);

  // 1, 2 and 3 mark it, as on the flashcards.
  useEffect(() => {
    if (step !== "compare") return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "1") onMark(true);
      else if (e.key === "2") onMark(false);
      else if (e.key === "3") again("say");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const track = (which: Track, label: string, ref?: typeof first) => (
    <button ref={ref} type="button" onClick={() => play(which)} className={quietButton}>
      <Icon d={playing === which ? STOP : PLAY} size={18} />
      {label}
    </button>
  );

  return (
    <>
      <Stage cue={<h2 className="text-balance">{saying.english}</h2>}>
        {step === "say" ? <Blanks>{saying.korean}</Blanks> : <BigKorean>{saying.korean}</BigKorean>}
        {/* Room for both rows of sounds, so the third step moves nothing. */}
        <div className="mt-3 min-h-24">
          {step !== "say" && (
            <div className="flex flex-wrap justify-center gap-x-6">
              {track("model", step === "hear" ? "Play it" : "Play the model", first)}
              {track("slow", "Slower")}
            </div>
          )}
          {step === "compare" && mine && <div>{track("mine", "Play mine")}</div>}
          <p role="status" className="text-quiet">
            {failed && "That sound didn\u2019t play. Try it again."}
          </p>
        </div>
      </Stage>

      <Dock>
        {step === "hear" && (
          <>
            <p className="mb-1 text-quiet">Listen, and say it out loud.</p>
            <StepButton
              onStep={() => {
                stop();
                setStep("say");
              }}
            >
              Say it from memory
            </StepButton>
            <button type="button" onClick={onCannot} className={quietButton}>
              Can&rsquo;t speak now
            </button>
          </>
        )}
        {step === "say" && (
          <>
            {mic ? (
              <Recorder
                tell={tell}
                onNoMic={onNoMic}
                onTake={(clip) => {
                  onRecorded();
                  compare(clip);
                }}
              />
            ) : (
              <>
                <p className="mb-1 text-balance text-center text-quiet">
                  Recording isn&rsquo;t available here. Say it out loud, then compare.
                </p>
                <StepButton onStep={() => compare(null)}>I said it</StepButton>
              </>
            )}
            <div className="flex flex-wrap justify-center gap-x-6">
              <button type="button" onClick={() => again("hear")} className={quietButton}>
                Hear it again
              </button>
              <button type="button" onClick={onCannot} className={quietButton}>
                Can&rsquo;t speak now
              </button>
            </div>
          </>
        )}
        {step === "compare" && (
          <>
            <p id="mark" className="mb-1">
              How did yours sound next to the model?
            </p>
            <div role="group" aria-labelledby="mark" className="grid w-full max-w-md grid-cols-3 gap-2">
              {(
                [
                  ["Got it", () => onMark(true)],
                  ["Missed a bit", () => onMark(false)],
                  ["Try again", () => again("say")],
                ] as const
              ).map(([label, act], i) => (
                <button
                  key={label}
                  type="button"
                  onKeyDown={(e) => e.repeat && e.preventDefault()}
                  onClick={(e) => !isSecondClick(e) && act()}
                  className="flex min-h-14 flex-col items-center justify-center rounded-[10px] border border-edge px-1 text-[0.9375rem] font-semibold transition-colors hover:border-ink active:bg-soft"
                >
                  {label}
                  <kbd aria-hidden="true" className="hidden font-sans text-sm font-normal text-quiet pointer-fine:block">
                    {i + 1}
                  </kbd>
                </button>
              ))}
            </div>
          </>
        )}
      </Dock>
    </>
  );
}

/** A line for each syllable, as long as the Korean it stands for. */
function Blanks({ children }: { children: string }) {
  const text = children.replace(/[.?!,]/g, "");
  return (
    <p
      aria-label="Say it in Korean"
      style={{ "--ems": children.length } as CSSProperties}
      className="text-fit font-medium tracking-tight"
    >
      {text.split(" ").map((word, i) => (
        <span key={i} aria-hidden="true" className="mx-[0.27em] inline-block whitespace-nowrap">
          {[...word].map((_, j) => (
            <span key={j} className="mx-[0.08em] inline-block h-[1.1em] w-[0.8em] border-b-2 border-edge" />
          ))}
        </span>
      ))}
    </p>
  );
}

/** The microphone button: press to start, press to stop, or just stop talking. */
function Recorder({
  tell,
  onTake,
  onNoMic,
}: {
  tell: boolean;
  onTake: (clip: Blob) => void;
  onNoMic: () => void;
}) {
  const [state, setState] = useState<"ready" | "asking" | "live">("ready");
  const take = useRef<Take | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const ring = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    button.current?.focus({ preventScroll: true });
    // Leaving mid-sentence lets go of the microphone and keeps nothing.
    return () => take.current?.cancel();
  }, []);

  function press() {
    if (take.current) {
      take.current.stop();
      return;
    }
    stopAudio();
    setState("asking");
    const started = startTake(
      () => setState("live"),
      (level) => ring.current?.style.setProperty("scale", String(1.08 + Math.min(1, level * 5) * 0.32)),
    );
    take.current = started;
    started.clip.then(
      (clip) => clip && onTake(clip),
      () => take.current === started && onNoMic(),
    );
  }

  return (
    <div className="flex flex-col items-center text-center">
      <button
        ref={button}
        type="button"
        aria-label={state === "live" ? "Stop recording" : "Start recording"}
        onKeyDown={(e) => e.repeat && e.preventDefault()}
        onClick={(e) => !isSecondClick(e) && press()}
        className="relative flex h-20 w-20 items-center justify-center rounded-full bg-action text-white transition-colors hover:bg-action-down"
      >
        <span
          ref={ring}
          aria-hidden="true"
          className={`absolute inset-0 rounded-full border-2 border-action transition-[scale] duration-75 ${state === "live" ? "" : "opacity-0"}`}
        />
        <Icon d={state === "live" ? STOP : MIC} size={30} />
      </button>
      <p role="status" className="mt-5">
        {state === "ready"
          ? "Tap and speak"
          : state === "asking"
            ? "Waiting for the microphone\u2026"
            : "Listening. Tap to stop."}
      </p>
      <p className={`mt-1 text-sm text-quiet ${tell ? "" : "invisible"}`}>
        Your recording stays on this device.
      </p>
    </div>
  );
}
