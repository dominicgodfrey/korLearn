import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

import { eraseJamo, jamoAt, typeJamo, type Edit } from "../hangul";
import {
  chooseKoreanKeys,
  isTouchFirst,
  koreanKeysOn,
  standAside,
  systemTypedHangul,
} from "../koreanKeys";
import { isSecondClick } from "../step";
import { hasHangul } from "../study";
import { KoreanKeyboard } from "./KoreanKeyboard";
import { quietButton, textField } from "./Page";

export type Field = HTMLInputElement | HTMLTextAreaElement;

/**
 * The field every written answer goes in, with everything about getting Hangul
 * into it: the switch for our own Korean keys, the keyboard on screen, and
 * getting out of the way of a Korean keyboard the device already has.
 *
 * `children` are what goes with the answer, Check above all. They sit between
 * the field and the keyboard, and on a phone they are kept in view above
 * whichever keyboard is up.
 */
export function KoreanField({
  ref,
  value,
  onChange,
  korean,
  readOnly,
  lines = 1,
  reading = false,
  labelledBy,
  describedBy,
  placeholder,
  className,
  onKeyDown,
  children,
}: {
  ref: RefObject<Field | null>;
  value: string;
  onChange: (value: string) => void;
  /** Whether the answer is in Korean. When it isn't, our keys start off. */
  korean: boolean;
  readOnly: boolean;
  /** More than one makes it a box to write sentences in. */
  lines?: number;
  /**
   * Whether there is something above to read first. The field may have focus,
   * but on a phone the keyboard waits until the field is touched.
   */
  reading?: boolean;
  labelledBy: string;
  describedBy?: string;
  placeholder: string;
  className: string;
  onKeyDown?: (e: KeyboardEvent<Field>) => void;
  children: ReactNode;
}) {
  const [on, setOn] = useState(() => korean && koreanKeysOn());
  const [shift, setShift] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  // Only a phone's keyboard comes and goes; under the field it just stays.
  const [open, setOpen] = useState(!reading);
  const root = useRef<HTMLDivElement>(null);
  const below = useRef<HTMLDivElement>(null);
  const keyboard = useRef<HTMLDivElement>(null);
  // True while a change is one of ours, not the device typing by itself.
  const ours = useRef(false);

  const typing = on && !readOnly;
  useKeepInView({ field: ref, below, keyboard, active: !readOnly, up: typing && open });

  // Touching anything but the answer puts the keyboard away, as a phone's own.
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (isTouchFirst() && !root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  /**
   * Typed through the browser's own editing, so undo, scrolling to the caret
   * and the change event all work as for any other key. It has no newer
   * equivalent. When the field is not focused, as when a screen reader is on
   * the keyboard, there is nothing to undo into and the text is set directly.
   */
  function apply(edit: Edit) {
    const field = ref.current;
    if (!field) return;
    ours.current = true;
    try {
      if (document.activeElement === field) {
        field.setSelectionRange(edit.start, edit.end);
        if (document.execCommand(edit.insert ? "insertText" : "delete", false, edit.insert)) return;
      }
      field.setRangeText(edit.insert, edit.start, edit.end, "end");
      field.dispatchEvent(new InputEvent("input", { bubbles: true }));
    } finally {
      ours.current = false;
    }
  }

  function selection(): [start: number, end: number] {
    const field = ref.current;
    return [field?.selectionStart ?? value.length, field?.selectionEnd ?? value.length];
  }

  function typeLetter(jamo: string) {
    apply(typeJamo(ref.current?.value ?? value, ...selection(), jamo));
  }

  function keyDown(e: KeyboardEvent<Field>) {
    onKeyDown?.(e);
    if (!typing || e.defaultPrevented) return;
    if (isSystemInput(e)) {
      standAside();
      setOn(false);
      return;
    }
    if (e.key === "Shift") setShift(true);
    // Shortcuts are not letters, whatever key they are on.
    if (e.ctrlKey || e.altKey || e.metaKey || e.getModifierState("AltGraph")) return;
    // A few remote and virtual keyboards say which letter but not which key.
    const code = e.code || `Key${e.key.toUpperCase()}`;
    setLit(code);
    const jamo = jamoAt(code, shift || e.shiftKey);
    if (jamo) {
      e.preventDefault();
      typeLetter(jamo);
      setShift(e.shiftKey);
    } else if (e.key === "Backspace") {
      const [start, end] = selection();
      const edit = start === end ? eraseJamo(e.currentTarget.value, start) : null;
      if (!edit) return;
      e.preventDefault();
      apply(edit);
    }
  }

  function input(e: FormEvent<Field>) {
    const { data, inputType } = e.nativeEvent as InputEvent;
    // Pasting or dropping Hangul in says nothing about the keyboard.
    const typed = !ours.current && !inputType?.startsWith("insertFrom");
    if (typed && data && hasHangul(data)) {
      systemTypedHangul();
      if (on) setOn(false);
    }
    onChange(e.currentTarget.value);
  }

  /** Back to the field after a tap or a click, never after a key press. */
  function backToField(pointer: boolean) {
    if (pointer) ref.current?.focus({ preventScroll: true });
  }

  const shared = {
    value,
    onChange: input,
    onKeyDown: keyDown,
    onKeyUp: (e: KeyboardEvent<Field>) => {
      if (e.key === "Shift") setShift(false);
      setLit(null);
    },
    onBlur: () => {
      setShift(false);
      setLit(null);
    },
    onClick: () => setOpen(true),
    // Before the first letter of an input method that gives no other sign.
    onCompositionStart: () => {
      if (!on) return;
      standAside();
      setOn(false);
    },
    readOnly,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy,
    lang: korean ? "ko" : "en",
    // "none" keeps the phone's own keyboard down while ours is up.
    inputMode: on ? ("none" as const) : ("text" as const),
    autoComplete: "off",
    autoCapitalize: "off",
    spellCheck: false,
    placeholder,
  };

  return (
    <div ref={root}>
      <div className={`flex justify-end ${readOnly ? "invisible" : ""}`}>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            const next = !on;
            // Drawn before the field is focused again, because a phone looks
            // at inputMode only as focus arrives.
            flushSync(() => {
              setOn(next);
              setOpen(true);
            });
            // On a question answered in English it is a passing need.
            if (korean) chooseKoreanKeys(next);
            if (e.detail > 0 && isTouchFirst()) ref.current?.blur();
            backToField(e.detail > 0);
          }}
          className="-mr-1 flex items-center gap-2 rounded px-1 py-1.5 text-xs pointer-coarse:py-2.5 text-stone-600 hover:text-stone-900 dark:text-stone-300 dark:hover:text-white"
        >
          Korean keys
          <span
            aria-hidden="true"
            className={`flex h-4 w-7 items-center rounded-full border border-stone-500 px-0.5 dark:border-stone-400 ${
              on ? "justify-end bg-stone-800 dark:bg-stone-200" : ""
            }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${
                on ? "bg-white dark:bg-stone-900" : "bg-stone-500 dark:bg-stone-400"
              }`}
            />
          </span>
        </button>
      </div>

      {lines > 1 ? (
        <textarea
          ref={ref as RefObject<HTMLTextAreaElement | null>}
          rows={lines}
          {...shared}
          className={`${textField} resize-y ${className}`}
        />
      ) : (
        <input
          ref={ref as RefObject<HTMLInputElement | null>}
          enterKeyHint="go"
          {...shared}
          className={`${textField} ${className}`}
        />
      )}

      <div ref={below}>{children}</div>

      {typing && (
        // On a phone the keyboard leaves the page's flow for the bottom edge,
        // and this holds its room so what is under it can be scrolled up. The
        // room stays when the keyboard is put away: closing it up would move
        // the page under the finger, and the tap would land on something else.
        <div className="mt-5 pointer-coarse:mt-0 pointer-coarse:h-64">
          <div
            ref={keyboard}
            className={`${open ? "" : "pointer-coarse:hidden"} pointer-coarse:fixed pointer-coarse:inset-x-0 pointer-coarse:bottom-0 pointer-coarse:z-10 pointer-coarse:border-t pointer-coarse:border-stone-300 pointer-coarse:bg-stone-100 pointer-coarse:px-1 pointer-coarse:pb-2 pointer-coarse:pt-1.5 dark:pointer-coarse:border-stone-700 dark:pointer-coarse:bg-stone-950`}
          >
            <KoreanKeyboard
              shift={shift}
              lit={lit}
              onJamo={(jamo, pointer) => {
                backToField(pointer);
                typeLetter(jamo);
                setShift(false);
              }}
              onText={(text, pointer) => {
                backToField(pointer);
                const [start, end] = selection();
                apply({ start, end, insert: text });
              }}
              onErase={(pointer) => {
                backToField(pointer);
                const [start, end] = selection();
                const text = ref.current?.value ?? value;
                const edit =
                  start === end
                    ? (eraseJamo(text, start) ?? { start: Math.max(0, start - 1), end, insert: "" })
                    : { start, end, insert: "" };
                if (edit.start < edit.end) apply(edit);
              }}
              onShift={() => setShift((s) => !s)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The quiet way out of a question, beside Check. Its second click is guarded
 * for the same reason Check's is.
 */
export function DontKnowButton({ onGiveUp }: { onGiveUp: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        if (!isSecondClick(e)) onGiveUp();
      }}
      className={quietButton}
    >
      I don&rsquo;t know
    </button>
  );
}

/**
 * Whether a key is being handled by an input method of the device's own.
 * Browsers disagree on how they say so: "Process", key code 229, or, on a Mac,
 * a Hangul letter as the key itself.
 */
function isSystemInput(e: KeyboardEvent): boolean {
  return (
    e.nativeEvent.isComposing || e.key === "Process" || e.keyCode === 229 || hasHangul(e.key)
  );
}

/**
 * On a phone, keeps the buttons under the field clear of the keyboard, ours or
 * the phone's, for as long as there is room for the field above them.
 */
function useKeepInView({
  field,
  below,
  keyboard,
  active,
  up,
}: {
  field: RefObject<HTMLElement | null>;
  below: RefObject<HTMLElement | null>;
  keyboard: RefObject<HTMLElement | null>;
  active: boolean;
  /** Whether our own keyboard is showing. */
  up: boolean;
}) {
  useEffect(() => {
    if (!active || !isTouchFirst()) return;
    const viewport = window.visualViewport;
    const buttons = below.current;

    function keep() {
      if (!field.current || !buttons) return;
      // Pinched in, the person is looking where they want to look.
      if (viewport && viewport.scale > 1.01) return;
      // A keyboard that covers the page rather than shrinking it leaves
      // nothing below to scroll up, so its height is added there.
      const covered = window.innerHeight - (viewport?.height ?? window.innerHeight);
      buttons.style.marginBottom = covered > MARGIN_PX ? `${covered}px` : "";
      if (document.activeElement !== field.current) return;
      const top = viewport?.offsetTop ?? 0;
      const bottom = Math.min(
        top + (viewport?.height ?? window.innerHeight),
        (up && keyboard.current?.getBoundingClientRect().top) || Infinity,
      );
      const hidden = buttons.getBoundingClientRect().bottom + MARGIN_PX - bottom;
      const room = field.current.getBoundingClientRect().top - MARGIN_PX - top;
      const by = Math.min(hidden, room);
      if (by > 0) window.scrollBy({ top: by });
    }

    viewport?.addEventListener("resize", keep);
    // With ours up, anything that changes the page's height, such as a figure
    // arriving, may push the buttons under it. Observing also runs it once.
    const watch = up ? new ResizeObserver(keep) : null;
    watch?.observe(document.body);
    return () => {
      viewport?.removeEventListener("resize", keep);
      watch?.disconnect();
      if (buttons) buttons.style.marginBottom = "";
    };
  }, [field, below, keyboard, active, up]);
}

const MARGIN_PX = 12;
