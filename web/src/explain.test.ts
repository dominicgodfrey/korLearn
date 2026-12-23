import assert from "node:assert/strict";
import { test } from "node:test";

import { curled, sentences, patternParts } from "./explain.ts";

test("an explanation is split where its sentences end", () => {
  assert.deepEqual(
    sentences("The equation sentence: N1 is N2. The topic comes first. 은 goes after a consonant."),
    ["The equation sentence: N1 is N2.", "The topic comes first.", "은 goes after a consonant."],
  );
  assert.deepEqual(sentences("Say 'too'. ㅓ is open."), ["Say 'too'.", "ㅓ is open."]);
});

test("a full stop inside a sentence does not split it", () => {
  assert.deepEqual(sentences("Use 씨 for Mr. Kim. Not e.g. a teacher."), [
    "Use 씨 for Mr. Kim.",
    "Not e.g. a teacher.",
  ]);
  assert.deepEqual(sentences("Like ㄱ (cf. 가) and so on"), ["Like ㄱ (cf. 가) and so on"]);
});

test("straight quotation marks are curled, each the right way", () => {
  assert.equal(curled("I'm Yuki."), "I’m Yuki.");
  assert.equal(curled("'A is not B'. It's 'also', 'too'."), "‘A is not B’. It’s ‘also’, ‘too’.");
  assert.equal(curled("topic particle ('as for')"), "topic particle (‘as for’)");
  assert.equal(curled("I’m"), "I’m");
  assert.equal(patternParts(curled("N도 'also'")).meaning, "‘also’");
});

test("nothing is lost", () => {
  const text = "Before ㄴ, k becomes ng: 합니다 → [함니다], 좋다 → [조타]. After k, ㄱ turns tense: 학교 → [학꾜].";
  assert.equal(sentences(text).join(" "), text);
});

test("the Korean of a title is told from the words around it", () => {
  assert.deepEqual(patternParts("Y-vowels: ㅑ ㅕ ㅛ ㅠ"), {
    name: "Y-vowels",
    korean: "ㅑ ㅕ ㅛ ㅠ",
    meaning: "",
  });
  assert.deepEqual(patternParts("N1은/는 N2이에요/예요"), {
    name: "",
    korean: "N1은/는 N2이에요/예요",
    meaning: "",
  });
  assert.deepEqual(patternParts("N도 'also'"), { name: "", korean: "N도", meaning: "'also'" });
  for (const words of [
    "Reading Hangul aloud",
    "The silent ㅇ at the start of a syllable",
    "Sound changes: nasalization, ㅎ and tensing",
    "Final consonants: seven sounds",
  ]) {
    assert.deepEqual(patternParts(words), { name: words, korean: "", meaning: "" });
  }
});
