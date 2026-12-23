import assert from "node:assert/strict";
import { test } from "node:test";

import { rightAnswer, type Asked } from "./missed.ts";

const asked = (over: Partial<Asked>): Asked => ({ kind: "fill_blank", prompt: "", answer: [], payload: null, english: "", ...over });

test("a missed question is listed by its right answer and what it answers", () => {
  assert.deepEqual(rightAnswer(asked({ prompt: "케빈___ 미국 사람이에요. (topic)", answer: ["은"], english: "Kevin is American." })), {
    answer: "케빈은 미국 사람이에요.",
    about: "Kevin is American.",
  });
  assert.deepEqual(rightAnswer(asked({ prompt: "ㄱ + ㅏ = ___", answer: ["가"] })), { answer: "ㄱ + ㅏ = 가", about: "" });
  assert.deepEqual(rightAnswer(asked({ prompt: "Listen #1: write the syllable you hear.", answer: ["아"], payload: { speak: "아" } })), {
    answer: "아",
    about: "Listen #1: write the syllable you hear.",
  });
  assert.deepEqual(rightAnswer(asked({ kind: "sentence", prompt: "I\u2019m Emma.", answer: ["저는 엠마예요.", "엠마예요."] })), {
    answer: "저는 엠마예요.",
    about: "I\u2019m Emma.",
  });
  assert.deepEqual(rightAnswer(asked({ kind: "matching", prompt: "Match them.", answer: ["x"], payload: { pairs: [["영국", "영어"], ["중국", "중국어"]] } })), {
    answer: "영국\u00a0\u2013\u00a0영어, 중국\u00a0\u2013\u00a0중국어",
    about: "Match them.",
  });
});
