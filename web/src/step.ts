import { useCallback, useRef, type KeyboardEvent, type MouseEvent } from "react";

/** How long a screen that exists to be read ignores the keyboard. */
const READ_FIRST_MS = 300;

/**
 * Whether a click is the tail of a double-click. The button that checks an
 * answer and the one that moves on sit in the same place, so the second click
 * would answer the next question blank, or skip past what was just said.
 */
export function isSecondClick(e: MouseEvent): boolean {
  return e.detail > 1;
}

/**
 * For the button or link that moves a run along: it takes focus when it
 * appears, and one press counts once. A held Enter never presses it, nor does
 * the second click of a double-click.
 *
 * With `top`, the screen it belongs to is one to read — a pattern, a
 * checkpoint, a score. It opens at its top rather than scrolled down to its
 * button, and an Enter meant for the screen before does not dismiss it.
 *
 * Spread the result on the element; a button's own onClick should start by
 * returning if the event is already defaultPrevented.
 */
export function useStep<T extends HTMLElement>({ top = false }: { top?: boolean } = {}) {
  const shown = useRef(0);
  const ref = useCallback(
    (el: T | null) => {
      if (!el) return;
      shown.current = Date.now();
      el.focus({ preventScroll: top });
      if (top) window.scrollTo(0, 0);
    },
    [top],
  );
  const onKeyDown = useCallback(
    (e: KeyboardEvent) => {
      // With the button still below the screen, Space is someone scrolling down
      // to read, not pressing something they cannot see.
      if (top && e.key === " " && e.currentTarget.getBoundingClientRect().top >= window.innerHeight) {
        e.preventDefault();
        window.scrollBy({ top: window.innerHeight * 0.8 });
        return;
      }
      // Still held from that scrolling when the button came into view.
      if (top && e.key === " " && e.repeat) e.preventDefault();
      if (e.key !== "Enter") return;
      if (e.repeat || (top && Date.now() - shown.current < READ_FIRST_MS)) e.preventDefault();
    },
    [top],
  );
  return { ref, onKeyDown };
}
