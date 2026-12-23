import assert from "node:assert/strict";
import { test } from "node:test";

import { pronounce, soundRule } from "./sounds.ts";

const said = (pairs: Record<string, string | null>) => {
  for (const [spelled, sound] of Object.entries(pairs)) assert.equal(pronounce(spelled), sound, spelled);
};

test("a final consonant moves over to a vowel", () => {
  said({
    한국어: "한구거", 음악: "으막", 목요일: "모교일", 일요일: "이료일", 단어: "다너", 옷이: "오시",
    먹어요: "머거요", 있어요: "이써요", 닭이: "달기", 앉아: "안자", 값이: "갑씨", 없어요: "업써요",
    읽어요: "일거요", 같이: "가치", 붙여요: "부처요", 강아지: "강아지", 사람: "사람", 이름: "이름",
  });
});

test("what follows a stop is said tense", () => {
  said({
    학생: "학쌩", 학교: "학꾜", 식당: "식땅", 반갑다: "반갑따", 앉다: "안따", 읽다: "익따",
    있다: "읻따", 없다: "업따", 넓다: "널따", 책상: "책쌍",
  });
});

test("a stop before ㄴ or ㅁ is said through the nose", () => {
  said({
    합니다: "함니다", 한국말: "한궁말", 작년: "장년", 일학년: "일항년", 감사합니다: "감사함니다",
    있는: "인는", 꽃만: "꼰만", 독립: "동닙", 종로: "종노", 연락: "열락", 설날: "설랄",
  });
});

test("ㅎ is lost before a vowel and breathes on ㄱ, ㄷ, ㅂ and ㅈ", () => {
  said({
    좋다: "조타", 좋아요: "조아요", 많다: "만타", 많아요: "마나요", 축하: "추카", 입학: "이팍",
    싫어요: "시러요", 좋습니다: "조씀니다", 놓는: "논는", 앉히다: "안치다", 닫히다: "다치다",
    못하다: "모타다", 전화: "전화", 안녕하세요: "안녕하세요",
  });
});

test("at the end only seven sounds are left", () => {
  said({ 낮: "낟", 부엌: "부억", 숲: "숩", 꽃: "꼳", 닭: "닥", 값: "갑", 밖: "박", 여덟: "여덜", 밥: "밥" });
});

test("each word by itself", () => {
  said({ "한국 사람": "한국 사람", "비가 오다": "비가 오다", "읽고 싶다": null });
});

test("saying it as it is said changes nothing more", () => {
  for (const w of ["한국어", "학생", "합니다", "좋다", "닭", "없어요", "앉다", "꽃이", "일학년", "독립"]) {
    const sound = pronounce(w)!;
    assert.equal(pronounce(sound), sound, w);
  }
});

test("no guess where the spelling does not say", () => {
  // 담다 is [담따] and 간다 is [간다]; 서울역 is [서울력] and 번역 is [버녁].
  said({
    담다: null, 닮다: null, 젊다: null, 신다: null, 간다: null, 안습니다: null, 서울역: null, 번역: null,
    앉다: "안따", 남기다: "남기다", 운동하다: "운동하다", 목요일: "모교일", 지역: "지역",
  });
  said({ 맛없다: null, 십육: null, 꽃잎: null, 읽고: null, "1학년": null, ㅏ: null, "": null, yes: null });
});

test("why a word is said as it is, in one line", () => {
  const rules: Record<string, string | null> = {
    단어: "The final ㄴ moves over to the next syllable.",
    값이: "The final ㅅ moves over to the next syllable, where it becomes ㅆ.",
    좋아요: "ㅎ is not said before a vowel.",
    많아: "ㅎ is not said before a vowel, and the final ㄴ moves over to the next syllable.",
    합니다: "ㅂ before ㄴ becomes ㅁ.",
    한국말: "ㄱ before ㅁ becomes ㅇ.",
    좋다: "ㅎ and ㄷ together become ㅌ.",
    축하: "ㄱ and ㅎ together become ㅋ.",
    식당: "ㄷ after ㄱ becomes ㄸ.",
    닭: "Of ㄺ only ㄱ is said.",
    앉다: "Of ㄵ only ㄴ is said, and ㄷ after it becomes ㄸ.",
    독립: "ㄱ before ㄹ becomes ㅇ, and ㄹ after it becomes ㄴ.",
    설날: "ㄴ after ㄹ becomes ㄹ.",
    낮: "ㅈ at the end of a syllable becomes ㄷ.",
    // Nothing changes, two things do, and it cannot be told.
    사람: null, 있습니다: null, 희망: null, 담다: null,
  };
  for (const [word, rule] of Object.entries(rules)) assert.equal(soundRule(word), rule, word);
});
