import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { KEY_ROWS } from "../hangul";
import { useTaught } from "../taught";
import { Icon } from "./Icon";

/**
 * What a screen reader calls each letter: its usual name in Latin letters,
 * since most voices skip a lone ㅂ in silence.
 */
const NAMES: Record<string, string> = {
  ㄱ: "giyeok", ㄴ: "nieun", ㄷ: "digeut", ㄹ: "rieul", ㅁ: "mieum", ㅂ: "bieup", ㅅ: "siot",
  ㅇ: "ieung", ㅈ: "jieut", ㅊ: "chieut", ㅋ: "kieuk", ㅌ: "tieut", ㅍ: "pieup", ㅎ: "hieut",
  ㄲ: "ssang giyeok", ㄸ: "ssang digeut", ㅃ: "ssang bieup", ㅆ: "ssang siot", ㅉ: "ssang jieut",
  ㅏ: "a", ㅑ: "ya", ㅓ: "eo", ㅕ: "yeo", ㅗ: "o", ㅛ: "yo", ㅜ: "u", ㅠ: "yu", ㅡ: "eu", ㅣ: "i",
  ㅐ: "ae", ㅒ: "yae", ㅔ: "e", ㅖ: "ye",
};

/**
 * The Korean keyboard on screen. On a computer it shows the layout and lights
 * the key being pressed, so typing teaches it. On a phone it is what is typed
 * on: tall keys, since ten across make them narrow, and the space and marks a
 * computer has keys for.
 *
 * Letters no lesson has taught yet are still there to press, but only the ones
 * that have look like keys: a first lesson has a handful to find its way in.
 *
 * On a phone it is one stop to Tab, with the arrow keys moving between its
 * keys. On a computer Tab passes it by, on its way from the field to Check.
 */
export function KoreanKeyboard({
  touch,
  digits,
  shift,
  lit,
  onJamo,
  onText,
  onErase,
  onShift,
}: {
  touch: boolean;
  /** Whether the answer has a figure in it, which gets them a row on a phone. */
  digits: boolean;
  shift: boolean;
  /** KeyboardEvent.code of the key held down on the real keyboard. */
  lit: string | null;
  /** `pointer` is false for a key pressed from the keyboard or by a screen reader. */
  onJamo: (jamo: string, pointer: boolean) => void;
  onText: (text: string, pointer: boolean) => void;
  onErase: (pointer: boolean) => void;
  onShift: () => void;
}) {
  const { letters } = useTaught();
  const [stop, setStop] = useState("KeyQ");
  const shared = (code: string) => ({
    code,
    touch,
    lit: lit === code,
    stop: touch && stop === code,
    onStop: () => setStop(code),
  });
  const mark = (char: string, code: string, name: string) => (
    <KeyButton key={code} {...shared(code)} name={name} onPress={(p) => onText(char, p)}>
      {char}
    </KeyButton>
  );

  return (
    <div
      role="toolbar"
      aria-label="Korean keyboard"
      onKeyDown={moveBetweenKeys}
      className={`mx-auto flex w-full touch-none select-none flex-col ${touch ? "max-w-xl gap-1" : "max-w-[32rem] gap-[5px]"}`}
    >
      {touch && digits && (
        <div data-keys className="flex gap-1">
          {[..."1234567890"].map((n) => mark(n, `Digit${n}`, n))}
        </div>
      )}
      {KEY_ROWS.map((keys, i) => (
        <div key={i} data-keys className={`flex ${touch ? "gap-1" : "gap-[5px]"} ${i === 1 ? "px-[5%]" : ""}`}>
          {i === 2 && (
            <KeyButton {...shared("Shift")} name="Shift" pressed={shift} wide onPress={onShift}>
              <Icon d="M12 4 4 12h4v7h8v-7h4z" />
            </KeyButton>
          )}
          {keys.map((k) => {
            const jamo = shift ? k.shifted : k.plain;
            return (
              <KeyButton
                key={k.code}
                {...shared(k.code)}
                name={NAMES[jamo] ?? jamo}
                corner={k.letter}
                faint={letters !== null && !letters.has(jamo)}
                onPress={(p) => onJamo(jamo, p)}
              >
                {jamo}
              </KeyButton>
            );
          })}
          {i === 2 && (
            <KeyButton {...shared("Backspace")} name="Backspace" wide repeats onPress={onErase}>
              <Icon d="M9 5h12v14H9l-6-7zM12 9.5l5 5M17 9.5l-5 5" />
            </KeyButton>
          )}
        </div>
      ))}
      {touch && (
        <div data-keys className="flex gap-1">
          {mark(",", "Comma", "comma")}
          <KeyButton {...shared("Space")} name="Space" widest onPress={(p) => onText(" ", p)}>
            <span className="font-sans text-sm text-quiet">space</span>
          </KeyButton>
          {mark(".", "Period", "full stop")}
          {mark("?", "Slash", "question mark")}
        </div>
      )}
    </div>
  );
}

/** How long Backspace is held before it repeats, and how fast it then goes. */
const HOLD_MS = 400;
const REPEAT_MS = 70;

function KeyButton({
  code,
  name,
  corner,
  faint,
  touch,
  lit,
  pressed,
  stop,
  wide,
  widest,
  repeats,
  onStop,
  onPress,
  children,
}: {
  code: string;
  name: string;
  /** The Latin letter printed on the same key, to find it by. */
  corner?: string;
  /** Not taught yet. */
  faint?: boolean;
  touch: boolean;
  lit: boolean;
  /** For Shift, which stays down. */
  pressed?: boolean;
  /** Whether Tab lands on this key. */
  stop: boolean;
  wide?: boolean;
  widest?: boolean;
  repeats?: boolean;
  onStop: () => void;
  onPress: (pointer: boolean) => void;
  children: ReactNode;
}) {
  const timer = useRef<number | undefined>(undefined);
  const typed = useRef(false);
  const press = useRef(onPress);
  press.current = onPress;
  // Not left to :active, which a phone shows late or not at all.
  const [down, setDown] = useState(false);
  const release = () => {
    window.clearTimeout(timer.current);
    setDown(false);
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);

  return (
    <button
      type="button"
      data-code={code}
      aria-label={name}
      aria-pressed={pressed}
      tabIndex={stop ? 0 : -1}
      onFocus={onStop}
      // Typed as the finger lands. A click comes only after it lifts, and not
      // at all when the next thumb is already down, which drops letters from
      // anyone typing quickly.
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        typed.current = true;
        setDown(true);
        onPress(true);
        if (!repeats) return;
        const again = () => {
          press.current(true);
          timer.current = window.setTimeout(again, REPEAT_MS);
        };
        timer.current = window.setTimeout(again, HOLD_MS);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      // Focus stays in the field being typed into.
      onMouseDown={(e) => e.preventDefault()}
      onContextMenu={(e) => e.preventDefault()}
      // From the keyboard or a screen reader there is only the click.
      onClick={() => {
        if (!typed.current) onPress(false);
        typed.current = false;
      }}
      className={[
        "relative flex min-w-0 basis-0 items-center justify-center rounded-md",
        touch ? "h-[clamp(2.75rem,6dvh,3.25rem)] text-xl" : "h-[2.625rem] text-lg hover:bg-bar",
        widest ? "grow-[5]" : wide ? "grow-[1.5]" : "grow",
        lit || pressed || down ? "bg-ink text-on-ink" : faint ? "text-quiet" : "bg-soft text-ink",
      ].join(" ")}
    >
      <span lang="ko">{children}</span>
      {corner && !touch && (
        <span className={`absolute bottom-0.5 right-1.5 text-[0.6875rem] leading-tight ${faint ? "" : "opacity-65"}`}>
          {corner}
        </span>
      )}
    </button>
  );
}

/** Arrow keys inside the keyboard: along a row, or to the nearest key in the next. */
function moveBetweenKeys(e: KeyboardEvent<HTMLElement>) {
  const step = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[e.key];
  const from = (e.target as HTMLElement).closest("button");
  if (!step || !from) return;
  e.preventDefault();
  const rows = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-keys]")]
    .filter((r) => r.getClientRects().length > 0)
    .map((r) => [...r.querySelectorAll("button")]);
  const y = rows.findIndex((r) => r.includes(from));
  const x = rows[y]!.indexOf(from);
  const [down, along] = step as [number, number];
  const next = rows[y + down];
  if (!next) return;
  const middle = (b: HTMLElement) => b.getBoundingClientRect().left + b.offsetWidth / 2;
  const target = along
    ? next[x + along]
    : next.reduce((a, b) =>
        Math.abs(middle(b) - middle(from)) < Math.abs(middle(a) - middle(from)) ? b : a,
      );
  target?.focus();
}
