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
import { Icon } from "./Icon";
import { KoreanKeyboard } from "./KoreanKeyboard";
import { quietButton } from "./Page";

export type Field = HTMLInputElement | HTMLTextAreaElement;

/** The parts of a written answer, for the screen to set out. */
export interface WrittenAnswer {
  field: ReactNode;
  /** Our keyboard, or nothing while it is off or put away. */
  keys: ReactNode;
  /** The button between our keys and the device's own. */
  keysSwitch: ReactNode;
  /** Whether the keys belong at the thumbs, or under the field to look at. */
  touch: boolean;
}

/**
 * The field every written answer goes in, with everything about getting Hangul
 * into it: the switch for our own Korean keys, the keyboard on screen, and
 * getting out of the way of a Korean keyboard the device already has.
 *
 * It goes in a form with a Dock, and Enter in the field submits that form. On a
 * phone the field is kept in view above the Dock.
 */
export function useKoreanField({
  ref,
  value,
  onChange,
  korean,
  readOnly = false,
  long = false,
  digits = false,
  reading = false,
  labelledBy,
  describedBy,
  className,
}: {
  ref: RefObject<Field | null>;
  value: string;
  onChange: (value: string) => void;
  /** Whether the answer is in Korean. When it isn't, our keys start off. */
  korean: boolean;
  readOnly?: boolean;
  /** A box for a sentence rather than a line for a word. */
  long?: boolean;
  /** Whether the answer has a figure in it. */
  digits?: boolean;
  /**
   * Whether there is something above to read. The field may have focus, but on
   * a phone the keyboard waits until the field is touched, and goes away when
   * what is above it is.
   */
  reading?: boolean;
  labelledBy: string;
  describedBy?: string;
  className: string;
}): WrittenAnswer {
  const [touch] = useState(isTouchFirst);
  const [on, setOn] = useState(() => korean && koreanKeysOn());
  const [shift, setShift] = useState(false);
  const [lit, setLit] = useState<string | null>(null);
  const [open, setOpen] = useState(!reading || !touch);
  // True while a change is one of ours, not the device typing by itself.
  const ours = useRef(false);

  const typing = on && !readOnly;
  useKeepInView(ref, touch && !readOnly, open);

  // On the click rather than the touch before it: putting the keyboard away
  // moves the page, and the click would land on something else.
  useEffect(() => {
    if (!open || !reading || !touch) return;
    const away = (e: MouseEvent) => {
      const dock = ref.current?.form?.querySelector("[data-dock]");
      const at = e.target as Node;
      if (at !== ref.current && !dock?.contains(at)) setOpen(false);
    };
    document.addEventListener("click", away);
    return () => document.removeEventListener("click", away);
  }, [open, reading, touch, ref]);

  // Enter, from any keyboard: some phones' never say which key was pressed,
  // only that a line was to be broken. An answer is never two lines.
  useEffect(() => {
    const field = ref.current;
    if (!field || !long) return;
    const enter = (e: InputEvent) => {
      if (e.inputType !== "insertLineBreak" && e.inputType !== "insertParagraph") return;
      e.preventDefault();
      field.form?.requestSubmit();
    };
    field.addEventListener("beforeinput", enter as EventListener);
    return () => field.removeEventListener("beforeinput", enter as EventListener);
  }, [long, ref]);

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
    enterKeyHint: "go" as const,
    autoComplete: "off",
    autoCapitalize: "off",
    spellCheck: false,
    className: `${writtenLine} ${className}`,
  };

  const field = long ? (
    <textarea ref={ref as RefObject<HTMLTextAreaElement | null>} rows={2} {...shared} />
  ) : (
    <input ref={ref as RefObject<HTMLInputElement | null>} {...shared} />
  );

  const keysSwitch = (
    <button
      type="button"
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
        if (e.detail > 0 && touch) ref.current?.blur();
        backToField(e.detail > 0);
      }}
      className={quietButton}
    >
      <Icon d="M3 7h18v11H3zM7 10.5h.01M10.3 10.5h.01M13.7 10.5h.01M17 10.5h.01M8 14.5h8" />
      {on ? "Use my keyboard" : "Korean keys"}
    </button>
  );

  const keys = typing && open && (
    <KoreanKeyboard
      touch={touch}
      digits={digits}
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
  );

  return { field, keys, keysSwitch, touch };
}

/** A line to write on: no box, and a heavier line while it has focus. */
const writtenLine =
  "w-full rounded-none border-0 border-b border-edge bg-transparent focus:border-ink focus:shadow-[0_1px_0_0_var(--ink)] focus:outline-none";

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
 * On a phone, keeps the field in view: the Dock clear of the phone's own
 * keyboard, and the field clear of the Dock, whichever keyboard is up.
 */
function useKeepInView(field: RefObject<Field | null>, active: boolean, open: boolean) {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!active || !viewport) return;
    const page = document.documentElement;

    // Some phones lay their keyboard over the page rather than shrink it.
    function uncover() {
      // Pinched in, the person is looking where they want to look.
      if (viewport!.scale > 1.01) return;
      const covered = window.innerHeight - viewport!.height - viewport!.offsetTop;
      page.style.setProperty("--covered", `${Math.max(0, Math.round(covered))}px`);
    }
    function keep() {
      uncover();
      const el = field.current;
      const dock = el?.form?.querySelector<HTMLElement>("[data-dock]");
      if (!el || !dock || document.activeElement !== el || viewport!.scale > 1.01) return;
      const box = el.getBoundingClientRect();
      // Where the Dock ends up, which may be higher than it is now: it never
      // rises above the form it is in, however tall the keys make it.
      const dockTop = Math.min(
        dock.getBoundingClientRect().top,
        viewport!.offsetTop + viewport!.height - dock.offsetHeight,
      );
      const hidden = box.bottom + HINT_PX - dockTop;
      const room = box.top - MARGIN_PX - viewport!.offsetTop;
      const by = Math.min(hidden, room);
      if (by > 0) window.scrollBy({ top: by });
    }

    viewport.addEventListener("resize", keep);
    viewport.addEventListener("scroll", uncover);
    // Something above may arrive late, such as a figure, and push the field
    // under the Dock. Observing also runs it once.
    const watch = open ? new ResizeObserver(keep) : null;
    watch?.observe(document.body);
    const dock = field.current?.form?.querySelector("[data-dock]");
    if (dock) watch?.observe(dock);
    return () => {
      viewport.removeEventListener("resize", keep);
      viewport.removeEventListener("scroll", uncover);
      watch?.disconnect();
      page.style.removeProperty("--covered");
    };
  }, [field, active, open]);
}

const MARGIN_PX = 12;
/** Room for the line of help right under the field. */
const HINT_PX = 36;
