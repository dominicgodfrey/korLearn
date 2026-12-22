/**
 * Whether korLearn turns the keys of a plain keyboard into Hangul, for people
 * with no Korean keyboard installed. On by default where there is a real
 * keyboard, off on a phone, whose own keyboard is better; either way the
 * learner's choice is kept for this browser.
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
  return window.matchMedia("(pointer: fine) and (hover: hover)").matches;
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

/** Whether this is held in the hands, where a keyboard belongs at the bottom. */
export function isTouchFirst(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}
