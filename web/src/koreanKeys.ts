/**
 * Whether korLearn's own Korean keys are in use: a plain keyboard typing Hangul,
 * or the keyboard we draw on a phone. On until switched off, since a page can't
 * ask a device whether it has a Korean keyboard, and a beginner's mostly does
 * not. The learner's choice is kept for this browser.
 */

const STORED_AS = "korlearn.koreanKeys";

/**
 * Set once an input method of the computer's own is seen at work. Two things
 * composing the same keys type everything twice, so ours stays out of the way
 * until it is switched on again.
 */
let aside = false;

export function koreanKeysOn(): boolean {
  if (aside) return false;
  try {
    const choice = localStorage.getItem(STORED_AS);
    if (choice !== null) return choice === "on";
  } catch {
    // Storage can be blocked. The default still works, it just isn't kept.
  }
  return true;
}

/** Keeps a choice made with the switch. */
export function chooseKoreanKeys(on: boolean) {
  aside = false;
  store(on);
}

/** The computer's own input method is handling keys. */
export function standAside() {
  aside = true;
}

/**
 * The computer typed Hangul by itself, so it has a Korean keyboard and will
 * next time too. Told apart from standing aside because a Chinese or Japanese
 * input method also composes, and whoever has only that still wants our keys.
 */
export function systemTypedHangul() {
  if (!aside && !koreanKeysOn()) return;
  aside = true;
  store(false);
}

function store(on: boolean) {
  try {
    localStorage.setItem(STORED_AS, on ? "on" : "off");
  } catch {
    // See above.
  }
}

const TYPED = { Korean: "korlearn.typedKorean", Shift: "korlearn.typedShift" };

/** Whether an answer in Korean was ever typed right in this browser, or one with a letter that takes Shift. */
export function hasTyped(what: keyof typeof TYPED): boolean {
  try {
    return localStorage.getItem(TYPED[what]) !== null;
  } catch {
    // Better never to say how than to say it every time.
    return true;
  }
}

export function haveTyped(what: keyof typeof TYPED) {
  try {
    localStorage.setItem(TYPED[what], "yes");
  } catch {
    // See above.
  }
}

/** Whether this is held in the hands, where a keyboard belongs at the bottom. */
export function isTouchFirst(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}
