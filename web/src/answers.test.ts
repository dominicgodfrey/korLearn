import assert from "node:assert/strict";
import { test } from "node:test";

import {
  acceptedForms,
  isBlank,
  isCorrect,
  spokenPassage,
  spokenAnswer,
  spokenText,
  wantsHangul,
  wrongOptions,
} from "./answers.ts";

const accepts = (entry: string, typed: string) => isCorrect(typed, acceptedForms(entry));

test("differences that are not mistakes", () => {
  for (const typed of ["학생", " 학생 ", "학생.", "학생,", "학생".normalize("NFD")]) {
    assert.ok(isCorrect(typed, ["학생"]), typed);
  }
  assert.ok(isCorrect("학\u200b생\ufeff", ["학생"]), "invisible marks from a paste");
  assert.ok(isCorrect("K", ["k"]));
  assert.ok(isCorrect("[으막]", ["으막"]));
  assert.ok(!isCorrect("", ["학생"]));
  assert.ok(!isCorrect("학셍", ["학생"]));
});

test("alternatives swap only what the slash joins", () => {
  for (const typed of ["은", "는", "은/는"]) assert.ok(accepts("은/는", typed), typed);
  for (const typed of ["갖다 주다", "갖다 드리다"]) assert.ok(accepts("갖다 주다/드리다", typed), typed);
  assert.ok(!accepts("갖다 주다/드리다", "드리다"));
  for (const typed of ["~어 보다", "~아 보다", "어 보다"]) assert.ok(accepts("~어/아 보다", typed), typed);
  assert.ok(!accepts("~어/아 보다", "어"));
  assert.ok(accepts("~어/아야 되다", "아야 되다"));
  assert.ok(!accepts("~(으)ㄹ 수 있다/없다", "없다"));
  assert.ok(accepts("~(으)ㄹ 수 있다/없다", "ㄹ 수 없다"));
  assert.ok(accepts("~(으)ㄹ 수 있다/없다", "~을 수 있다"));
  assert.ok(accepts("~(으)ㄹ게요", "을게요"));
});

test("whole phrases on both sides of a slash", () => {
  for (const typed of ["안녕히 가세요", "안녕히 계세요"]) {
    assert.ok(accepts("안녕히 가세요/안녕히 계세요", typed), typed);
  }
  assert.ok(accepts("주다 / 드리다", "드리다"));
});

test("a part in parentheses is optional", () => {
  for (const typed of ["눈이 오다", "눈 오다", "눈(이) 오다"]) assert.ok(accepts("눈(이) 오다", typed), typed);
  for (const typed of ["식사하다", "식사"]) assert.ok(accepts("식사(하다)", typed), typed);
});

test("no wrong option is also right", () => {
  const lexicon = [
    { korean: "이", english: ["tooth", "two"] },
    { korean: "이", english: ["two", "2"] },
    { korean: "예", english: ["yes (polite)"] },
    { korean: "네", english: ["yes", "I see"] },
    { korean: "씨", english: ["Mr."] },
    { korean: "군", english: ["Mr"] },
  ];
  const two = wrongOptions(lexicon[1]!, lexicon);
  assert.deepEqual(two, ["yes (polite)", "Mr."]);
  assert.deepEqual(wrongOptions(lexicon[3]!, lexicon), ["tooth", "two", "Mr."]);
});

test("only the word is read aloud", () => {
  assert.equal(spokenText("한국어 [한구거]"), "한국어");
  assert.equal(spokenText("비(가) 오다"), "비 오다");
  assert.equal(spokenText("[으막]"), "으막");
  assert.equal(spokenText("ㅇ + ㅏ = 아"), "");
  assert.equal(spokenText("ㄱ ㅋ ㄲ"), "");
  assert.equal(spokenText("k"), "");
});

test("a dialogue is read without its speakers' names", () => {
  assert.equal(spokenPassage("지민: 이름이 뭐예요?\n케빈: 케빈이에요."), "이름이 뭐예요?\n케빈이에요.");
  assert.equal(spokenPassage("저는 다니엘이에요."), "저는 다니엘이에요.");
});

test("what counts as nothing typed", () => {
  for (const typed of ["", "  ", " . ", "\u200b"]) assert.ok(isBlank(typed), JSON.stringify(typed));
  for (const typed of ["ㄱ", "k", "1"]) assert.ok(!isBlank(typed), typed);
});

test("whether a question is answered in Korean", () => {
  for (const accepted of [["학생"], ["ㅘ"], ["1학년"], acceptedForms("~(으)ㄹ 수 있다/없다"), ["TV를 보다"], ["숲 (p), 낮 (t)"]]) {
    assert.ok(wantsHangul(accepted), accepted.join());
  }
  for (const accepted of [["k", "ㄱ"], ["student"], ["[한구거]: the final ㄱ links to the next vowel."], []]) {
    assert.ok(!wantsHangul(accepted), accepted.join());
  }
});

test("an entry copied as it is shown is right", () => {
  for (const typed of ["~어/아 보다", "어/아 보다"]) assert.ok(accepts("~어/아 보다", typed), typed);
  for (const typed of ["~(으)ㄹ 수 있다/없다", "(으)ㄹ 수 있다/없다"]) {
    assert.ok(accepts("~(으)ㄹ 수 있다/없다", typed), typed);
  }
});

test("one answer is read aloud, not every one that is right", () => {
  assert.equal(spokenAnswer(["네", "예"]), "네");
  assert.equal(spokenAnswer(["ㅘ", "와"]), "와");
  assert.equal(spokenAnswer(["비(가) 오다", "비가 오다"]), "비 오다");
  assert.equal(spokenAnswer(["k"]), "");
  assert.equal(spokenAnswer([]), "");
});
