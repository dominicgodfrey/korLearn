import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { matchSentence } from "./mistakes.ts";
import { fillIn, particleReason, sentenceReasons, soundReason, wordsOf } from "./sentence.ts";

test("a sentence is put together with its answer, and said without its notes", () => {
  assert.deepEqual(fillIn("케빈___ 미국 사람이에요. (topic)", "은"), {
    before: "케빈",
    filled: "은",
    after: " 미국 사람이에요. (topic)",
    korean: "케빈은 미국 사람이에요.",
  });
  assert.equal(fillIn("중국 사람이에요? ___, 일본 사람이에요.", "아니요")?.korean, "중국 사람이에요? 아니요, 일본 사람이에요.");
  assert.equal(fillIn("커피를 ___?  (마시다 + ~어/아도 되다)", "마셔도 돼요")?.korean, "커피를 마셔도 돼요?");
});

test("what is not a Korean sentence has nothing to say as a whole", () => {
  for (const prompt of [
    "ㅇ + ㅏ = ___",
    "ㄴ ㅏ ㅁ ㅜ → ___",
    "음악 is said [___]",
    "저는 (___) 학생이에요.",
    "___",
  ]) {
    assert.equal(fillIn(prompt, "아")?.korean, "", prompt);
  }
  assert.equal(fillIn("Listen #1: write the syllable you hear.", "아"), null);
  assert.equal(fillIn("이것___ 책___.", "은"), null);
  assert.equal(fillIn("저는 학생___.", ""), null);
});

const reason = (prompt: string, answer: string, typed = "") => particleReason(prompt, [answer], typed);

test("each particle is explained by the sound before it", () => {
  assert.equal(reason("다니엘 씨는 영국 사람___.", "이에요"), "사람 ends in a consonant (ㅁ), so 이에요.");
  assert.equal(reason("저는 유키___.", "예요"), "유키 ends in a vowel, so 예요.");
  assert.equal(reason("케빈___ 미국 사람이에요. (topic)", "은"), "케빈 ends in a consonant (ㄴ), so 은.");
  assert.equal(reason("엠마___ 선생님이에요.", "는"), "엠마 ends in a vowel, so 는.");
  assert.equal(reason("저는 3학년___ 아니에요.", "이"), "3학년 ends in a consonant (ㄴ), so 이.");
  assert.equal(reason("저는 메이___ 아니에요.", "가"), "메이 ends in a vowel, so 가.");
  assert.equal(reason("밥___ 먹어요.", "을"), "밥 ends in a consonant (ㅂ), so 을.");
  assert.equal(reason("커피___ 마셔요.", "를"), "커피 ends in a vowel, so 를.");
  assert.equal(reason("빵___ 우유", "과"), "빵 ends in a consonant (ㅇ), so 과.");
  assert.equal(reason("우유___ 빵", "와"), "우유 ends in a vowel, so 와.");
  assert.equal(reason("집___ 가요.", "으로"), "집 ends in a consonant (ㅂ), so 으로.");
  assert.equal(reason("학교___ 가요.", "로"), "학교 ends in a vowel, so 로.");
  assert.equal(reason("지하철___ 가요.", "로"), "지하철 ends in ㄹ, so 로.");
});

test("the other spelling is the same story; another particle is named first; the rest is left alone", () => {
  const prompt = "케빈___ 미국 사람이에요. (topic)";
  assert.equal(reason(prompt, "은", "는"), "케빈 ends in a consonant (ㄴ), so 은.");
  assert.equal(reason(prompt, "은", "도"), "This blank takes 은/는. 케빈 ends in a consonant (ㄴ), so 은.");
  assert.equal(reason(prompt, "은", "가"), "This blank takes 은/는. 케빈 ends in a consonant (ㄴ), so 은.");
  assert.equal(reason("다니엘 씨는 영국 사람___.", "이에요", "이예요"), null);
  assert.equal(reason("학생이 ___.", "아니에요"), null);
  assert.equal(particleReason(prompt, ["은", "는"], "이"), null);
});

test("도 is explained by what it replaces", () => {
  const prompt = "유키 씨___ 1학년이에요. (also)";
  assert.equal(reason(prompt, "도", "는"), "도 means “too” and replaces 은/는.");
  assert.equal(reason(prompt, "도", "가"), "도 means “too” and replaces 이/가.");
  assert.equal(reason(prompt, "도", "에"), null);
  assert.equal(reason(prompt, "도"), null);
  assert.equal(reason("아무___ 없어요.", "도", "는"), null, "not the 도 that means too");
});

test("another answer that is right is never denied", () => {
  const prompt = "학교___ 가요.";
  assert.equal(particleReason(prompt, ["로", "에"], "를"), "This blank takes 로 or 에.");
  assert.equal(particleReason(prompt, ["로", "에"], "으로"), "학교 ends in a vowel, so 로.");
  assert.equal(particleReason(prompt, ["에", "로"], "를"), null);
});

test("a word asked for as it sounds gets the rule, unless something else went wrong", () => {
  const sound = (word: string, answer: string, typed = "") => soundReason(`${word} is said [___]`, [answer], typed);
  const moves = "The final ㄴ moves over to the next syllable.";
  assert.equal(sound("단어", "다너", "단어"), moves);
  assert.equal(sound("단어", "다너", "다어"), moves);
  assert.equal(sound("단어", "다너"), moves, "not known at all");
  assert.equal(sound("단어", "다너", "하하하"), moves);
  assert.equal(sound("단어", "다너", "다노"), null, "the vowel is off, which no rule changes");
  assert.equal(sound("단어", "단너", "단어"), null, "the lesson says otherwise");
  assert.equal(soundReason("다니엘 씨는 영국 사람___.", ["이에요"], "예요"), null);
});

test("a figure is read in Korean, and what cannot be told is not guessed", () => {
  assert.equal(reason("답은 3___.", "이에요"), "3 is read 삼, which ends in a consonant (ㅁ), so 이에요.");
  assert.equal(reason("답은 12___.", "예요"), "2 is read 이, which ends in a vowel, so 예요.");
  assert.equal(reason("7___ 나눠요.", "로"), "7 is read 칠, which ends in ㄹ, so 로.");
  for (const before of ["답은 10", "저는 Kevin", "이건 TV", "이건 ㅁ", "학생 ", "한국(Korea)", ""]) {
    assert.equal(reason(`${before}___.`, "이에요"), null, before);
  }
  // Written against the rule: something else is going on.
  assert.equal(reason("유키___.", "이에요"), null);
});

test("every word the public lessons ask for by sound has its rule", () => {
  const file = new URL("../../content/hangul/H03.json", import.meta.url);
  const { exercises } = JSON.parse(readFileSync(file, "utf8")) as { exercises: { prompt: string; answer: string[] }[] };
  const sounds = exercises.filter((e) => e.prompt.includes("is said ["));
  assert.equal(sounds.length, 19);
  for (const { prompt, answer } of sounds) assert.notEqual(soundReason(prompt, answer, ""), null, prompt);
});

test("every sentence of the public Lesson 1 fills in, and none is explained wrongly", () => {
  const file = new URL("../../content/ik-beginner1/L01.json", import.meta.url);
  const { exercises } = JSON.parse(readFileSync(file, "utf8")) as {
    exercises: { kind: string; prompt: string; answer: string[]; english?: string }[];
  };
  const blanks = exercises.filter((e) => e.kind === "fill_blank");
  assert.equal(blanks.length, 13);
  const pairs = ["은", "는", "이", "가", "이에요", "예요"];
  for (const { prompt, answer, english } of blanks) {
    assert.ok(fillIn(prompt, answer[0]!)?.korean, prompt);
    assert.ok(english, prompt);
    assert.equal(particleReason(prompt, answer, "") !== null, pairs.includes(answer[0]!), prompt);
  }
});

test("a sentence is its words", () => {
  assert.deepEqual(wordsOf("아니요, 저는 1학년이에요."), ["아니요", "저는", "1학년이에요"]);
  assert.deepEqual(wordsOf(" . "), []);
});

test("a sentence missed is told which rules it broke, two at most", () => {
  const why = (typed: string, answer: string) => sentenceReasons(typed, answer).join(" ");
  assert.equal(why("저는 엠마이에요", "저는 엠마예요."), "엠마 ends in a vowel, so 예요.");
  assert.equal(
    why("메이 씨은 대학생예요", "메이 씨는 대학생이에요"),
    "씨 ends in a vowel, so 는. 대학생 ends in a consonant (ㅇ), so 이에요.",
  );
  assert.equal(why("저는 1학년가 아니에요", "저는 1학년이 아니에요"), "1학년 ends in a consonant (ㄴ), so 이.");
  assert.equal(
    why("케빈 씨는도 3학년예요", "케빈 씨도 3학년이에요"),
    "도 means \u201ctoo\u201d and replaces 은/는. 3학년 ends in a consonant (ㄴ), so 이에요.",
  );
  assert.equal(why("저는 선생님이에요", "저도 선생님이에요"), "도 means \u201ctoo\u201d and replaces 은/는.");
  assert.equal(
    why("유키은 일본 선생님예요", "유키는 일본어 선생님이에요"),
    "유키 ends in a vowel, so 는. 일본 is the country, and 일본어 is the language.",
  );
  assert.equal(why("저는 1학년이에요 아니에요", "저는 1학년이 아니에요"), "아니에요 takes 이/가 before it, not 이에요/예요.");
  assert.equal(why("저는 중국이에요", "저는 중국 사람이에요"), "사람 is missing.");
  assert.equal(why("아니요 영국 이에요", "아니요, 영국 사람이에요"), "사람 is missing.");
  assert.equal(why("네, 2학년이에요", "아니요, 2학년이에요"), "Start with 아니요.");
  assert.equal(why("2학년이에요", "아니요, 2학년이에요"), "Start with 아니요.");
  assert.equal(why("엠마이에요", "저는 엠마예요"), "저는 is missing. 엠마 ends in a vowel, so 예요.");
  // Only letters or a number are off, or nothing is.
  assert.equal(why("저는 엠바예요", "저는 엠마예요"), "");
  assert.equal(why("케빈도 2학년이에요", "케빈도 3학년이에요"), "");
  assert.equal(why("저는 엠마예요", "저는 엠마예요"), "");
});

test("the tiles of every sentence make a right answer, and no other order of the same words does", () => {
  const lesson = JSON.parse(readFileSync(new URL("../../content/ik-beginner1/L01.json", import.meta.url), "utf8")) as {
    exercises: { kind: string; prompt: string; answer: string[]; payload?: { decoys?: string[] } }[];
  };
  const orders = (words: string[]): string[][] =>
    words.length < 2 ? [words] : words.flatMap((w, i) => orders(words.toSpliced(i, 1)).map((rest) => [w, ...rest]));
  const sentences = lesson.exercises.filter((e) => e.kind === "sentence");
  assert.ok(sentences.length >= 15);
  for (const { prompt, answer, payload } of sentences) {
    const own = wordsOf(answer[0]!);
    const right = orders(own).filter((o) => matchSentence(o.join(" "), answer));
    assert.deepEqual(right, [own], prompt);
    // A decoy in the place of any word is wrong, or it would not be one.
    for (const decoy of payload?.decoys ?? []) {
      own.forEach((_, i) => assert.equal(matchSentence(own.with(i, decoy).join(" "), answer), null, `${prompt} ${decoy}`));
    }
  }
});
