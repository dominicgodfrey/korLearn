import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { KEY_ROWS } from "../hangul";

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
 * The Korean keyboard on screen. Under the field on a computer, where it shows
 * the layout and lights the key being pressed, so typing teaches it; along the
 * bottom edge on a phone, at thumb size, with the figures and marks a computer
 * has keys for.
 *
 * To Tab it is one stop, with the arrow keys moving between its keys, so it
 * never stands between the field and the next button.
 */
export function KoreanKeyboard({
  shift,
  lit,
  onJamo,
  onText,
  onErase,
  onShift,
}: {
  shift: boolean;
  /** KeyboardEvent.code of the key held down on the real keyboard. */
  lit: string | null;
  /** `pointer` is false for a key pressed from the keyboard or by a screen reader. */
  onJamo: (jamo: string, pointer: boolean) => void;
  onText: (text: string, pointer: boolean) => void;
  onErase: (pointer: boolean) => void;
  onShift: () => void;
}) {
  const [stop, setStop] = useState("KeyQ");
  const shared = (code: string) => ({
    code,
    lit: lit === code,
    stop: stop === code,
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
      className="mx-auto flex max-w-xl touch-none select-none flex-col gap-1.5 pointer-coarse:gap-1"
    >
      <div data-keys className={`${row} pointer-fine:hidden`}>
        {[..."1234567890"].map((n) => mark(n, `Digit${n}`, n))}
      </div>
      {KEY_ROWS.map((keys, i) => (
        <div key={i} data-keys className={`${row} ${i === 1 ? "px-[5%]" : ""}`}>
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
      <div data-keys className={row}>
        {mark(",", "Comma", "comma")}
        <KeyButton {...shared("Space")} name="Space" widest onPress={(p) => onText(" ", p)}>
          <span className="font-sans text-xs text-stone-500 dark:text-stone-400">space</span>
        </KeyButton>
        {mark(".", "Period", "full stop")}
        {mark("?", "Slash", "question mark")}
      </div>
    </div>
  );
}

const row = "flex gap-1.5 pointer-coarse:gap-1";

/** How long Backspace is held before it repeats, and how fast it then goes. */
const HOLD_MS = 400;
const REPEAT_MS = 70;

function KeyButton({
  code,
  name,
  corner,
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
  const release = () => window.clearTimeout(timer.current);
  useEffect(() => release, []);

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
        "relative flex h-10 min-w-0 basis-0 items-center justify-center rounded-md border text-lg pointer-coarse:h-11",
        widest ? "grow-[5]" : wide ? "grow-[1.5]" : "grow",
        lit || pressed
          ? "border-stone-800 bg-stone-800 text-white dark:border-stone-200 dark:bg-stone-200 dark:text-stone-900"
          : "border-stone-300 bg-white text-stone-900 active:bg-stone-200 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-100 dark:active:bg-stone-700",
      ].join(" ")}
    >
      <span lang="ko">{children}</span>
      {corner && (
        <span className="absolute left-1.5 top-0.5 text-[0.625rem] opacity-60 pointer-coarse:hidden">
          {corner}
        </span>
      )}
    </button>
  );
}

/** Shift and Backspace, drawn: not every font has their signs. */
function Icon({ d }: { d: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={20}
      height={20}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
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
