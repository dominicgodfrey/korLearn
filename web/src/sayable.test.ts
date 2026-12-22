import assert from "node:assert/strict";
import { test } from "node:test";

import type { GrammarPoint, VocabItem } from "./api.ts";
import { itemResult, sayingKey, sayings, sentencesOf } from "./sayable.ts";

const point = (id: number, exampleKorean: string, exampleEnglish = "x."): GrammarPoint => ({
  id,
  slug: `g${id}`,
  title: "t",
  explanation: "",
  exampleKorean,
  exampleEnglish,
});
let next = 0;
const word = (korean: string, pos = "noun"): VocabItem => ({
  id: ++next,
  korean,
  english: ["a", "b"],
  pos,
  speechLevel: "",
  irregular: null,
  notes: "",
});
const korean = (list: { korean: string }[]) => list.map((s) => s.korean);

test("two sentences are said one at a time, if the English parts the same way", () => {
  const [a, b] = sayings([point(1, "중국 사람이에요? 네, 중국 사람이에요.", "Are you Chinese? Yes, I'm Chinese.")], []);
  assert.deepEqual([a!.korean, a!.english, a!.part], ["중국 사람이에요?", "Are you Chinese?", 0]);
  assert.deepEqual([b!.korean, b!.english, b!.part], ["네, 중국 사람이에요.", "Yes, I'm Chinese.", 1]);
  assert.notEqual(sayingKey(a!), sayingKey(b!));

  const whole = sayings([point(1, "네. 가요.", "Yes, I'm going.")], []);
  assert.deepEqual(korean(whole), ["네. 가요."]);
  assert.deepEqual(sentencesOf("This is Mr. Kim. Hello!"), ["This is Mr. Kim.", "Hello!"]);
  assert.deepEqual(sentencesOf("No stop"), ["No stop"]);
});

test("a chart or a sum is not something to say, and notes are not said", () => {
  const points = [
    point(1, "아 · 어 · 오"),
    point(2, "ㅇ + ㅏ = 아"),
    point(3, "닭 [닥] · 값 [갑]"),
    point(4, "감사합니다 [감사함니다]", "Thank you."),
  ];
  assert.deepEqual(korean(sayings(points, [])), ["감사합니다"]);
});

test("words: whole utterances first, single syllables last, nothing said twice before the rest", () => {
  const points = [point(1, "저는 학생이에요.")];
  const vocab = [
    word("은/는", "particle"),
    word("과", "counter"),
    word("반갑다", "adjective"),
    word("일"),
    word("학생"),
    word("이름"),
    word("아니요", "interjection"),
    word("미국"),
    word("한국"),
    word("일본"),
    word("중국"),
    word("영국"),
    word("영어"),
    word("인사"),
  ];
  assert.deepEqual(korean(sayings(points, vocab)), [
    "저는 학생이에요.", "아니요", "이름", "미국", "한국", "일본", "중국", "영국", "영어", "인사",
  ]);
});

test("dictionary forms only fill a lesson with too little else", () => {
  const verbs = ["가다", "오다", "먹다", "보다", "자다", "사다", "하다", "쓰다", "읽다"].map((v) => word(v, "verb"));
  const few = sayings([point(1, "가요.")], [word("학교"), ...verbs]);
  assert.equal(few.length, 8);
  assert.deepEqual(korean(few).slice(0, 3), ["가요.", "학교", "가다"]);
});

test("another run brings other words, and the same run always the same", () => {
  const vocab = Array.from({ length: 25 }, (_, i) => word(`단어${i}`));
  const [one, two] = [sayings([], vocab, 0), sayings([], vocab, 1)];
  assert.equal(one.length, 10);
  assert.deepEqual(sayings([], vocab, 0), one);
  assert.equal(korean(one).filter((k) => korean(two).includes(k)).length, 0);
  assert.equal(new Set(korean(sayings([], vocab, 2))).size, 10);
});

test("many sentences still leave room for a word, and no lesson runs past ten", () => {
  const points = Array.from({ length: 14 }, (_, i) => point(i, `문장${i}이에요.`));
  const got = sayings(points, [word("이름"), word("미국")]);
  assert.equal(got.length, 10);
  assert.equal(got.at(-1)!.korean, "이름");
});

test("a pattern of two sentences is answered once, and only right if both were", () => {
  const items = sayings([point(7, "가요? 네.", "Going? Yes.")], [word("이름")]);
  assert.equal(itemResult(items, [], 0, true), null);
  assert.equal(itemResult(items, [true], 1, true), true);
  assert.equal(itemResult(items, [false], 1, true), false);
  assert.equal(itemResult(items, [true], 1, false), false);
  assert.equal(itemResult(items, [false, false], 2, true), true);
});
