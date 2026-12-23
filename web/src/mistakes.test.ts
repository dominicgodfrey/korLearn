import assert from "node:assert/strict";
import { test } from "node:test";

import { acceptedForms } from "./answers.ts";
import {
  doubledIn,
  explainMistake,
  heldAgainst,
  matchSentence,
  slipOf,
  type Mistake,
  type Piece,
} from "./mistakes.ts";

/** Marks what differs with brackets: 학[셍]. A gap is an empty pair. */
const show = (pieces: Piece[]) => pieces.map((p) => (p.same ? p.text : `[${p.text}]`)).join("");

const lined = (m: Mistake | null) =>
  m && [...(m.lined ? [show(m.lined.typed), show(m.lined.answer)] : []), ...m.reasons];

function explained(typed: string, ...accepted: string[]) {
  return lined(explainMistake(typed, accepted));
}

test("one letter", () => {
  assert.deepEqual(explained("학셍", "학생"), ["학[셍]", "학[생]", "ㅐ, not ㅔ. They sound the same."]);
  assert.deepEqual(explained("하생", "학생"), ["[하]생", "[학]생", "missing ㄱ"]);
  assert.deepEqual(explained("이릉", "이름"), ["이[릉]", "이[름]", "ㅁ, not ㅇ"]);
  assert.deepEqual(explained("업서요", "없어요")?.[0], "[업][서]요");
  assert.deepEqual(explained("미궁", "미국"), ["미[궁]", "미[국]", "ㄱ, not ㅇ"]);
  assert.deepEqual(explained("이", "일"), ["[이]", "[일]", "missing ㄹ"]);
  assert.deepEqual(explained("일", "이"), ["[일]", "[이]", "extra ㄹ"]);
  assert.deepEqual(explained("달", "닭"), ["[달]", "[닭]", "ㄺ, not ㄹ"]);
  assert.deepEqual(explained("까만", "가만"), ["[까]만", "[가]만", "ㄱ, not ㄲ"]);
});

test("a consonant in the wrong syllable", () => {
  assert.deepEqual(explained("한국어", "한구거"), ["한[국][어]", "한[구][거]", "ㄱ goes in 거"]);
  assert.deepEqual(explained("먹어요", "머거요")?.slice(2), ["ㄱ goes in 거"]);
});

test("nothing is said to have moved when a letter is only missing or extra", () => {
  assert.deepEqual(explained("여어", "영어"), ["[여]어", "[영]어", "missing ㅇ"]);
  assert.deepEqual(explained("앙이", "아이"), ["[앙]이", "[아]이", "extra ㅇ"]);
  assert.equal(slipOf("여어", ["영어"], TAUGHT), "missing");
  assert.equal(slipOf("앙이", ["아이"], TAUGHT), "extra");
});

test("spelled the way it is said", () => {
  const heard: [typed: string, answer: string][] = [
    ["한구거", "한국어"], ["학쌩", "학생"], ["반갑따", "반갑다"], ["일항년", "일학년"],
    ["머거요", "먹어요"], ["이써요", "있어요"], ["일거요", "읽어요"], ["닥", "닭"], ["부억", "부엌"],
    ["조아요", "좋아요"], ["감사함니다", "감사합니다"], ["추카", "축하"],
  ];
  for (const [typed, answer] of heard) {
    assert.deepEqual(explained(typed, answer)?.slice(2), [`That\u2019s how it sounds. It\u2019s spelled ${answer}.`], typed);
  }
  assert.deepEqual(explained("일항년", "1학년", "일학년")?.[1], "일[학]년", "the form it sounds like");
});

test("a letter moved the other way sounds right too, once it is known to be a word", () => {
  for (const [typed, answer] of [["살암", "사람"], ["일음", "이름"]] as const) {
    const said = explainMistake(typed, [answer], TAUGHT);
    assert.deepEqual(said?.reasons, [`That\u2019s how it sounds. It\u2019s spelled ${answer}.`]);
    assert.notEqual(said.lined, null);
    // "X is said [___]": the sound may be the answer, and what was typed its spelling.
    assert.ok(!explainMistake(typed, [answer])?.reasons.some((r) => r.includes("sounds")), typed);
  }
});

test("what cannot be told apart by ear says so", () => {
  const same = "They sound the same.";
  assert.deepEqual(explained("네", "내"), ["[네]", "[내]", `ㅐ, not ㅔ. ${same}`]);
  assert.deepEqual(explained("애", "얘")?.slice(2), ["ㅒ, not ㅐ"]);
  assert.deepEqual(explained("에요", "예요")?.slice(2), [`ㅖ, not ㅔ. ${same}`]);
  assert.deepEqual(explained("웨", "왜")?.slice(2), [`ㅙ, not ㅞ. ${same}`]);
  assert.deepEqual(explained("선셍님이에오", "선생님이에요")?.slice(2), ["ㅐ, not ㅔ", "ㅛ, not ㅗ"]);
});

test("another word that has been taught is named for what it means", () => {
  const meant = (typed: string, ...accepted: string[]) => explainMistake(typed, accepted, TAUGHT)?.reasons;
  assert.deepEqual(meant("사", "삼"), ["사 means four."]);
  assert.deepEqual(meant("이", "일"), ["이 means two."], "of two spelled the same, the later");
  assert.deepEqual(meant("이학년", "1학년", "일학년"), ["이학년 means sophomore."]);
  assert.deepEqual(meant("씨", "이"), ["씨 means Mr."]);
  assert.deepEqual(lined(explainMistake("학생", ["사"], TAUGHT)), ["학생 means student."], "however far off");
  assert.equal(explainMistake("은", ["일"], TAUGHT), null, "a particle has no meaning to give");
  assert.equal(explainMistake("네", ["예"], TAUGHT), null, "nor one that means the same");
  assert.equal(explainMistake("사", ["삼"])?.reasons.join(), "missing ㅁ", "not where the answer is no word");
});

test("a syllable too many or too few", () => {
  assert.deepEqual(explained("안녕하세", "안녕하세요"), ["안녕하세[]", "안녕하세[요]", "missing 요"]);
  assert.deepEqual(explained("학생이", "학생"), ["학생[이]", "학생[]", "extra 이"]);
  assert.deepEqual(explained("한구", "한국어"), null);
  assert.deepEqual(explained("머", "머리"), ["머[]", "머[리]", "missing 리"], "half of a short word");
  assert.deepEqual(explained("리", "머리"), null);
});

test("spacing", () => {
  assert.deepEqual(explained("비가오다", "비가 오다"), ["비가[]오다", "비가[ ]오다", "check the spacing"]);
  assert.deepEqual(explained("한국 사람", "한국사람")?.slice(2), ["check the spacing"]);
  assert.deepEqual(explained("갈수있다", "갈 수 있다")?.slice(2), ["check the spacing"], "said once");
  assert.deepEqual(explained("수있다", "수 있다")?.slice(2), ["check the spacing"], "however short");
});

test("particles are named whole", () => {
  assert.deepEqual(explained("저은", "저는")?.slice(2), ["는, not 은"]);
  assert.deepEqual(explained("저은 학생", "저는 학생")?.slice(2), ["저 ends in a vowel, so 는."]);
  assert.deepEqual(explained("는", "은"), ["[는]", "[은]"], "nothing to add to the marks");
});

test("the nearest accepted form is the one compared", () => {
  assert.deepEqual(explained("아니오", "네", "아니요", "아뇨"), ["아니[오]", "아니[요]", "ㅛ, not ㅗ"]);
  const forms = acceptedForms("안녕히 가세요/안녕히 계세요");
  assert.equal(show(explainMistake("안녕히 계새요", forms)!.lined!.answer), "안녕히 계[세]요");
  assert.equal(show(explainMistake("은", ["은/는", "는"])!.lined!.answer), "[는]", "never the shorthand");
});

test("another word is not a near miss", () => {
  assert.equal(explained("사과", "학생"), null);
  assert.equal(explained("영국", "미국", "한국"), null);
  assert.equal(explained("이", "가"), null);
  assert.deepEqual(explainMistake("student", ["학생"]), { lined: null, reasons: ["Write it in Korean."] });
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

const word = (korean: string, english: string, ...accept: string[]) => ({ korean, english: [english], accept });
const TAUGHT = [
  word("이", "tooth"),
  word("학생", "student"),
  word("이", "two (Sino-Korean)"),
  word("일", "one (Sino-Korean)"),
  word("삼", "three (Sino-Korean)"),
  word("사", "four (Sino-Korean)"),
  word("안녕하세요", "hello"),
  word("까만", "black"),
  word("1학년", "freshman", "일학년", "일 학년"),
  word("2학년", "sophomore", "이학년", "이 학년"),
  word("은/는", "topic particle ('as for')"),
  word("이/가", "subject particle"),
  word("네", "yes"),
  word("예", "yes (formal)"),
  word("씨", "Mr."),
];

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
  assert.equal(slipOf("잇ㅅ어요", ["있어요"]), "doubled");
});

test("a doubled letter typed as two plain ones says which keys make it", () => {
  assert.equal(slipOf("압바", ["아빠"], TAUGHT), "doubled");
  assert.equal(slipOf("ㄱㄱ", ["ㄲ"]), "doubled");
  assert.equal(slipOf("ㄷ덕복ㄱ이", ["떡볶이"], TAUGHT), "doubled");
  assert.deepEqual(explainMistake("압비", ["아빠"], TAUGHT)?.reasons, ["Press Shift, then ㅂ, to make ㅃ."]);
  assert.equal(slipOf("압비", ["아빠"], TAUGHT), null, "something else is off too");
  // The same letters the other way round, and one that has both.
  assert.equal(slipOf("하꾜", ["학교"], TAUGHT), null);
  assert.equal(doubledIn("학교", ["학교"]), null);
  assert.equal(doubledIn("학겨", ["학교"]), null);
});

test("a wrong number is no letter out of place", () => {
  assert.equal(slipOf("케빈도 2학년이에요", ["케빈도 3학년이에요"]), null);
  assert.deepEqual(explainMistake("케빈도 2학년이에요", ["케빈도 3학년이에요"])?.reasons, ["3, not 2"]);
});

test("a whole sentence is judged by its words, and forgiven its spacing", () => {
  const accepted = ["아니요, 저는 2학년이에요.", "아니요, 2학년이에요."];
  for (const right of ["아니요, 저는 2학년이에요.", "아니요 저는 2학년이에요", " 아니요.  2학년이에요 ", "아니요, 2 학년이에요."]) {
    assert.equal(matchSentence(right, accepted), "right", right);
  }
  assert.equal(matchSentence("아니요 저는2학년이에요", accepted), "spaced");
  assert.equal(matchSentence("아니 요, 2학년이에요", accepted), "spaced");
  for (const wrong of ["", " . ", "2학년이에요", "아니요, 2학년예요", "저는 아니요 2학년이에요"]) {
    assert.equal(matchSentence(wrong, accepted), null, wrong);
  }
});

test("a sentence missed is held against the nearest that is right", () => {
  const accepted = ["저는 학생이 아니에요.", "저는 학생이 아녜요.", "학생이 아니에요.", "학생이 아녜요."];
  assert.deepEqual(heldAgainst("wrong", "학생가 아녜요.", accepted), { typed: "학생가 아녜요", accepted: ["학생이 아녜요"], sentence: true, whole: "학생이 아녜요." });
  assert.deepEqual(heldAgainst("spaced", "학생이아니에요", accepted), { typed: "학생이아니에요", accepted: ["학생이 아니에요"], sentence: true, whole: "학생이 아니에요." });
  assert.deepEqual(heldAgainst("right", "학생이 아니에요", accepted), { typed: "학생이 아니에요.", accepted: ["학생이 아니에요."], sentence: true, whole: "학생이 아니에요." });
  // The same words in another order are held against themselves, not a shorter sentence.
  const names = ["메이는 대학생이에요.", "메이 씨는 대학생이에요."];
  assert.deepEqual(heldAgainst("wrong", "대학생이에요 씨는 메이", names).accepted, ["메이 씨는 대학생이에요"]);
  assert.deepEqual(explainMistake("대학생이에요 씨는 메이", ["메이 씨는 대학생이에요"]), {
    lined: null,
    reasons: ["The words are right, but not their order."],
  });
  // A short form nobody wrote is not what a full one is held against.
  const short = ["저는 1학년이 아니에요.", "저는 1학년이 아녜요.", "전 1학년이 아니에요."];
  assert.deepEqual(heldAgainst("wrong", "저는 1학년이 아니요", short).accepted, ["저는 1학년이 아니에요"]);
  assert.deepEqual(heldAgainst("wrong", "저 엠마예요", ["저는 엠마예요.", "전 엠마예요."]).accepted, ["저는 엠마예요"]);
  assert.deepEqual(heldAgainst("wrong", "저는 중국이에요", ["저는 중국 사람이에요.", "저는 중국인이에요."]).accepted, ["저는 중국 사람이에요"]);
  assert.deepEqual(heldAgainst("wrong", "저은 중국인이에요", ["저는 중국 사람이에요.", "저는 중국인이에요."]).accepted, ["저는 중국인이에요"]);
  assert.equal(heldAgainst("wrong", "유키은 한국 사람이에요", ["유키는 한국 사람이에요?"]).whole, "유키는 한국 사람이에요?");
  assert.deepEqual(heldAgainst("wrong", "전 1학년가 아니에요", short).accepted, ["전 1학년이 아니에요"]);
  // Nothing is near, so it is not held against whichever is shortest.
  assert.deepEqual(heldAgainst("wrong", "영어 클래스", accepted).accepted, ["저는 학생이 아니에요"]);
  // Giving up shows what the lesson teaches, whatever had been started on.
  assert.deepEqual(heldAgainst("unknown", "학생", accepted).accepted, ["저는 학생이 아니에요."]);
  assert.deepEqual(explainMistake("학생가 아녜요", ["학생이 아녜요"])?.reasons, ["학생 ends in a consonant (ㅇ), so 이."]);
});
