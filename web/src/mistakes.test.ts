import assert from "node:assert/strict";
import { test } from "node:test";

import { acceptedForms } from "./answers.ts";
import { explainMistake, slipOf, type Piece } from "./mistakes.ts";

/** Marks what differs with brackets: 학[셍]. A gap is an empty pair. */
const show = (pieces: Piece[]) => pieces.map((p) => (p.same ? p.text : `[${p.text}]`)).join("");

function explained(typed: string, ...accepted: string[]) {
  const m = explainMistake(typed, accepted);
  return m && [show(m.typed), show(m.answer), ...m.reasons];
}

test("one letter", () => {
  assert.deepEqual(explained("학셍", "학생"), ["학[셍]", "학[생]", "ㅐ, not ㅔ"]);
  assert.deepEqual(explained("하생", "학생"), ["[하]생", "[학]생", "missing ㄱ"]);
  assert.deepEqual(explained("이릉", "이름"), ["이[릉]", "이[름]", "ㅁ, not ㅇ"]);
  assert.deepEqual(explained("업서요", "없어요")?.[0], "[업][서]요");
  assert.deepEqual(explained("미궁", "미국"), ["미[궁]", "미[국]", "ㄱ, not ㅇ"]);
  assert.deepEqual(explained("이", "일"), ["[이]", "[일]", "missing ㄹ"]);
  assert.deepEqual(explained("일", "이"), ["[일]", "[이]", "extra ㄹ"]);
  assert.deepEqual(explained("닥", "닭"), ["[닥]", "[닭]", "ㄺ, not ㄱ"]);
  assert.deepEqual(explained("까만", "가만"), ["[까]만", "[가]만", "ㄱ, not ㄲ"]);
});

test("a consonant in the wrong syllable", () => {
  assert.deepEqual(explained("머거요", "먹어요"), ["[머][거]요", "[먹][어]요", "ㄱ goes in 먹"]);
  assert.deepEqual(explained("일거요", "읽어요")?.slice(2), ["ㄱ goes in 읽"]);
  assert.deepEqual(explained("한국어", "한구거"), ["한[국][어]", "한[구][거]", "ㄱ goes in 거"]);
  assert.deepEqual(explained("이써요", "있어요")?.slice(2), ["ㅆ goes in 있"]);
});

test("a syllable too many or too few", () => {
  assert.deepEqual(explained("안녕하세", "안녕하세요"), ["안녕하세[]", "안녕하세[요]", "missing 요"]);
  assert.deepEqual(explained("학생이", "학생"), ["학생[이]", "학생[]", "extra 이"]);
  assert.deepEqual(explained("한구", "한국어"), null);
});

test("spacing", () => {
  assert.deepEqual(explained("비가오다", "비가 오다"), ["비가[]오다", "비가[ ]오다", "check the spacing"]);
  assert.deepEqual(explained("한국 사람", "한국사람")?.slice(2), ["check the spacing"]);
  assert.deepEqual(explained("갈수있다", "갈 수 있다")?.slice(2), ["check the spacing"], "said once");
  assert.deepEqual(explained("수있다", "수 있다")?.slice(2), ["check the spacing"], "however short");
});

test("particles are named whole", () => {
  assert.deepEqual(explained("저은 학생", "저는 학생")?.slice(2), ["는, not 은"]);
  assert.deepEqual(explained("는", "은"), ["[는]", "[은]"], "nothing to add to the marks");
});

test("the nearest accepted form is the one compared", () => {
  assert.deepEqual(explained("아니오", "네", "아니요", "아뇨"), ["아니[오]", "아니[요]", "ㅛ, not ㅗ"]);
  const forms = acceptedForms("안녕히 가세요/안녕히 계세요");
  assert.equal(show(explainMistake("안녕히 계새요", forms)!.answer), "안녕히 계[세]요");
  assert.equal(show(explainMistake("은", ["은/는", "는"])!.answer), "[는]", "never the shorthand");
});

test("another word is not a near miss", () => {
  assert.equal(explained("사과", "학생"), null);
  assert.equal(explained("영국", "미국", "한국"), null);
  assert.equal(explained("이", "가"), null);
  assert.equal(explained("student", "학생"), null);
  assert.equal(explained("t", "k", "ㄱ"), null);
  assert.equal(explained("", "학생"), null);
  assert.equal(explained(" . ", "학생"), null);
  assert.equal(explained("학생.", "학생"), null, "not a mistake at all");
  assert.equal(explained("학생", ), null);
});

test("many small differences are marked, not listed", () => {
  const m = explained("저는 하국어 선샌님이에오", "저는 한국어 선생님이에요")!;
  assert.deepEqual(m, ["저는 [하]국어 선[샌]님이에[오]", "저는 [한]국어 선[생]님이에[요]"]);
  assert.deepEqual(explained("선샌님이에오", "선생님이에요")?.slice(2), ["ㅇ, not ㄴ", "ㅛ, not ㅗ"]);
});

test("composed or not, it is the same text", () => {
  assert.deepEqual(explained("학셍".normalize("NFD"), "학생"), explained("학셍", "학생"));
});

const TAUGHT = ["학생", "이", "일", "안녕하세요", "까만"];

test("a slip is one thing out of place", () => {
  const slips: [typed: string, answer: string, slip: string][] = [
    ["하생", "학생", "missing"],
    ["아녕하세요", "안녕하세요", "missing"],
    ["ㅏ니요", "아니요", "missing"],
    ["학생일", "학생이", "extra"],
    ["학생ㅇ", "학생", "extra"],
    ["머거요", "먹어요", "moved"],
    ["한국어", "한구거", "moved"],
    ["학새ㅇ", "학생", "moved"],
    ["비가오다", "비가 오다", "spacing"],
    ["갈수있다", "갈 수 있다", "spacing"],
  ];
  for (const [typed, answer, slip] of slips) assert.equal(slipOf(typed, [answer], TAUGHT), slip, typed);
});

test("what there is to learn is never a slip", () => {
  const misses: [typed: string, answer: string, why: string][] = [
    ["학셍", "학생", "ㅐ or ㅔ"],
    ["머리", "모리", "ㅓ or ㅗ"],
    ["그", "구", "ㅡ or ㅜ"],
    ["까만", "가만", "tense"],
    ["코기", "고기", "aspirated"],
    ["부억", "부엌", "a final that sounds the same"],
    ["업다", "없다", "half of a double final"],
    ["조아요", "좋아요", "a final not heard"],
    ["으자", "의자", "a different vowel"],
    ["이", "일", "another word"],
    ["안녕하세", "안녕하세요", "a whole syllable"],
    ["하셍", "학생", "two things"],
    ["하생 이", "학생이", "a letter and a space"],
    ["사과", "학생", "nothing alike"],
    ["", "학생", "nothing at all"],
    ["학생.", "학생", "right"],
  ];
  for (const [typed, answer, why] of misses) assert.equal(slipOf(typed, [answer], TAUGHT), null, why);
});

test("in a grammar question a letter too few may be the question", () => {
  assert.equal(slipOf("예쁘", ["예쁜"]), null);
  assert.equal(slipOf("가어요", ["갔어요"]), null);
  assert.equal(slipOf("머거요", ["먹어요"]), "moved");
  assert.equal(slipOf("할수있어요", ["할 수 있어요"]), "spacing");
});
