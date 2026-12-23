import assert from "node:assert/strict";
import { test } from "node:test";

import type { Chapter, StudyMode } from "./api.ts";
import { furthest, introParts, lessonName, nextStep, soundLeft, stepLeft, stepPath, stepsOf, titleParts, upNext } from "./lesson.ts";
import { extrasFor, MODULES } from "./modules.ts";

const modes = MODULES.map((m) => m.mode);
const [listen, flip, learn, grammar, say, reading] = [
  "listen",
  "vocab_flip",
  "vocab_learn",
  "grammar",
  "speak",
  "comprehension",
] as const;

/** A lesson with these modes finished, in the order given. */
function lesson(id: number, finished: StudyMode[] = [], counts = {}): Chapter {
  return {
    id,
    book: "Book",
    lessonNo: id,
    position: id,
    title: `Lesson ${id}`,
    deadlineAt: null,
    vocabCount: 5,
    counts: { byEar: 0, vocab: 5, grammar: 2, exercises: 4, passages: 1, ...counts },
    progress: modes.map((mode) => {
      const at = finished.indexOf(mode);
      return {
        mode,
        sessions: at < 0 ? 0 : 1,
        lastEndedAt: at < 0 ? null : `2026-01-0${at + 1}T12:00:00.000Z`,
        bestScore: at < 0 ? null : 1,
      };
    }),
  };
}

const left = (l: Chapter) => stepLeft(l, true)?.spec.mode ?? null;
const next = (lessons: Chapter[], here: Parameters<typeof upNext>[1]) => {
  const step = upNext(lessons, here);
  return step && [step.lesson.id, step.spec.mode];
};

test("every step has its own address and mode", () => {
  assert.equal(new Set(MODULES.map((m) => m.route)).size, MODULES.length);
  assert.equal(new Set(modes).size, MODULES.length);
});

test("a lesson is walked in order", () => {
  assert.equal(left(lesson(1)), learn);
  assert.equal(left(lesson(1, [learn])), grammar);
  assert.equal(left(lesson(1, [learn, grammar])), say);
  assert.equal(left(lesson(1, [learn, grammar, say])), reading);
  assert.equal(left(lesson(1, modes)), null);
});

test("a lesson that teaches the letters explains them before its words", () => {
  const letters = lesson(1, [], { byEar: 3 });
  assert.deepEqual(stepsOf(letters).map((m) => m.mode), [listen, grammar, learn, say, reading]);
  assert.equal(left(letters), listen);
  assert.equal(stepLeft(letters, false)?.spec.mode, grammar);
  assert.equal(left(lesson(1, [listen, grammar], { byEar: 3 })), learn);
});

test("flashcards are there to use, and never the next step", () => {
  assert.ok(!stepsOf(lesson(1)).some((m) => m.mode === flip));
  assert.deepEqual(extrasFor(lesson(1).counts).map((m) => m.mode), [flip]);
  assert.deepEqual(extrasFor({ ...lesson(1).counts, vocab: 0 }), []);
  // Having flipped through them changes nothing about where you are.
  assert.equal(left(lesson(1, [learn, flip])), grammar);
  assert.deepEqual(next([lesson(1, [learn])], { lessonId: 1, mode: flip }), [1, grammar]);
});

test("a step passed over waits until the ones after it are done", () => {
  assert.equal(left(lesson(1, [grammar])), say);
  assert.equal(left(lesson(1, [grammar, say, reading])), learn);
});

test("going back over a step picks up at the first one still to do", () => {
  assert.equal(left(lesson(1, [grammar, say, learn])), reading);
});

test("a step the lesson has nothing for is not one of its steps", () => {
  const short = lesson(1, [learn, say], { grammar: 0, passages: 0 });
  assert.deepEqual(stepsOf(short).map((m) => m.mode), [learn, say]);
  assert.equal(left(short), null);
});

test("a step that is all sound is passed over where nothing can speak", () => {
  const silent = lesson(1, [learn, grammar], { byEar: 3 });
  assert.equal(stepLeft(silent, true)?.spec.mode, say);
  assert.equal(stepLeft(silent, false)?.spec.mode, reading);
  assert.equal(stepLeft(lesson(1, [learn, grammar, reading]), false), null);
});

test("next is in the lesson you are in, then in the lessons after it", () => {
  const lessons = [lesson(1), lesson(2, [learn]), lesson(3, modes), lesson(4)];
  assert.deepEqual(next(lessons, null), [1, learn]);
  assert.deepEqual(next(lessons, { lessonId: 2 }), [2, grammar]);
  assert.deepEqual(next(lessons, { lessonId: 3 }), [4, learn]);
  // A lesson gone from the content says nothing about where you are.
  assert.deepEqual(next(lessons, { lessonId: 99 }), [1, learn]);
});

test("next never looks back", () => {
  assert.equal(next([lesson(1), lesson(2, modes)], { lessonId: 2 }), null);
  assert.equal(next([], null), null);
});

test("the step just finished counts before the server has said so", () => {
  const lessons = [lesson(1, [learn, grammar, say]), lesson(2)];
  assert.deepEqual(next(lessons, { lessonId: 1, mode: reading }), [2, learn]);
  assert.deepEqual(next([lesson(1)], { lessonId: 1, mode: learn }), [1, grammar]);
  // Done again, with nothing left in the lesson.
  assert.deepEqual(next([lesson(1, modes), lesson(2)], { lessonId: 1, mode: learn }), [2, learn]);
});

test("the furthest lesson reached is never behind one already done", () => {
  const lessons = [lesson(1, [learn]), lesson(2, [grammar]), lesson(3)];
  assert.equal(furthest(lessons, 1)?.id, 2, "going back to the first");
  assert.equal(furthest(lessons, 3)?.id, 3, "begun, with nothing finished yet");
  assert.equal(furthest([lesson(1), lesson(2)], null)?.id, 1);
  assert.equal(furthest([], null), undefined);
});

test("a step's address", () => {
  assert.equal(stepPath(upNext([lesson(7)], null)!), "/chapters/7/learn");
});

test("a title in its two parts", () => {
  assert.deepEqual(titleParts("인사 — Greetings"), { korean: "인사", english: "Greetings" });
  assert.deepEqual(titleParts("받침과 발음 — Final consonants and sound changes"), {
    korean: "받침과 발음",
    english: "Final consonants and sound changes",
  });
  assert.deepEqual(titleParts("Fixture"), { korean: "", english: "Fixture" });
  assert.deepEqual(titleParts("Review — part 2"), { korean: "", english: "Review — part 2" });
});

test("an intro's first sentence", () => {
  assert.deepEqual(introParts("One: two. Three. Four."), { first: "One: two.", rest: "Three. Four." });
  assert.deepEqual(introParts("Say it. 한국어 next."), { first: "Say it.", rest: "한국어 next." });
  assert.deepEqual(introParts("Only one."), { first: "Only one.", rest: "" });
  assert.deepEqual(introParts("Mr. e.g. this stays whole. Next"), {
    first: "Mr. e.g. this stays whole.",
    rest: "Next",
  });
  assert.deepEqual(introParts(""), { first: "", rest: "" });
});

test("until a voice is known, only what is the same either way is said", () => {
  const seen = (lessons: Chapter[], voice?: boolean) => {
    const { step, lesson } = nextStep(lessons, null, voice);
    return [step && step.spec.mode, lesson && lesson.id];
  };
  // Sound comes next, in the same lesson: where is known, what is not.
  const ear = [lesson(1, [], { byEar: 3 }), lesson(2)];
  assert.deepEqual(seen(ear), [undefined, 1]);
  assert.deepEqual(seen(ear, true), [listen, 1]);
  assert.deepEqual(seen(ear, false), [grammar, 1]);
  // It is all that is left of the lesson, so not even that.
  const last = [lesson(1, [flip, learn, grammar, reading]), lesson(2)];
  assert.deepEqual(seen(last), [undefined, undefined]);
  assert.deepEqual(seen(last, false), [learn, 2]);
  assert.deepEqual(seen([lesson(1)]), [learn, 1]);
  assert.deepEqual(seen([lesson(1, modes)]), [null, null]);
});

test("the steps left that need a voice, from where you are on", () => {
  const read = [flip, learn, grammar, reading];
  const lessons = [lesson(1, [], { byEar: 3 }), lesson(2, read, { byEar: 3 }), lesson(3, read)];
  assert.deepEqual(soundLeft(lessons, { lessonId: 2 }), ["Letters by ear", "Listen and repeat"]);
  assert.deepEqual(soundLeft(lessons, { lessonId: 3 }), ["Listen and repeat"]);
  assert.deepEqual(soundLeft([lesson(1, modes)], null), []);
});

test("a lesson goes by its book too, since every book has a Lesson 1", () => {
  assert.equal(lessonName({ book: "Hangul", lessonNo: 1 }), "Hangul, Lesson\u00a01");
  assert.equal(lessonName({ book: "Integrated Korean Beginning 1", lessonNo: 1 }), "Beginning 1, Lesson\u00a01");
});
