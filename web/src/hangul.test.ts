import assert from "node:assert/strict";
import { test } from "node:test";

import { allKeys, compose, eraseJamo, jamoAt, KEY_ROWS, keysOf, lettersOf, strokes, type Edit, typeJamo } from "./hangul.ts";

interface Field {
  text: string;
  caret: number;
}

const apply = (f: Field, e: Edit): Field => ({
  text: f.text.slice(0, e.start) + e.insert + f.text.slice(e.end),
  caret: e.start + e.insert.length,
});

/** Types US key presses, a capital meaning Shift. Anything else is itself. */
function press(keys: string, from: Field = { text: "", caret: 0 }): Field {
  return [...keys].reduce((f, k) => {
    const jamo = /[a-z]/i.test(k) ? jamoAt(`Key${k.toUpperCase()}`, k !== k.toLowerCase()) : undefined;
    return apply(
      f,
      jamo ? typeJamo(f.text, f.caret, f.caret, jamo) : { start: f.caret, end: f.caret, insert: k },
    );
  }, from);
}

/** Every text on the way back to nothing. */
function backspaces(text: string): string[] {
  const seen: string[] = [];
  for (let f: Field = { text, caret: text.length }; f.caret > 0; ) {
    f = apply(f, eraseJamo(f.text, f.caret) ?? { start: f.caret - 1, end: f.caret, insert: "" });
    seen.push(f.text);
  }
  return seen;
}

const WORDS: [string, string][] = [
  ["gkrtod", "학생"],
  ["dkssudgktpdy", "안녕하세요"],
  ["anjdPdy", "뭐예요"],
  ["djqtdjdy", "없어요"],
  ["dlfrdjdy", "읽어요"],
  ["Rkaks", "까만"],
  ["Tkdenddl", "쌍둥이"],
  ["dmlwk", "의자"],
  ["dho", "왜"],
  ["ekfrdl", "닭이"],
  ["rkqtdmf", "값을"],
  ["aksgdkdy", "많아요"],
  ["dkswdkdy", "앉아요"],
  ["dlTdjdy", "있어요"],
  ["rhoscksgdkdy", "괜찮아요"],
  ["dhkdy", "와요"],
  ["rnlemfdl", "귀들이"],
  ["dnpdlxj", "웨이터"],
  ["ghltk", "회사"],
  ["dPQmek", "예쁘다"],
  ["dOrl", "얘기"],
  ["qkRdp", "밖에"],
  ["dlfgdjqjfuTdjdy", "잃어버렸어요"],
  ["1gkrsus", "1학년"],
  ["dkslfk, sp.", "아니라, 네."],
];

test("words from their keys", () => {
  for (const [keys, word] of WORDS) assert.equal(press(keys).text, word);
});

test("backspace takes one letter at a time, back through each word", () => {
  for (const [keys, word] of WORDS) {
    const steps = backspaces(word);
    assert.equal(steps.length, keys.length, `${word}: as many steps back as keys`);
    assert.equal(steps.at(-1), "");
    // Whatever is left can be typed on from: the rest of the keys finish it.
    steps.forEach((left, i) => {
      const f = press(keys.slice(keys.length - 1 - i), { text: left, caret: left.length });
      assert.equal(f.text, word, `${word} from ${left}`);
    });
  }
  assert.deepEqual(backspaces("학생"), ["학새", "학ㅅ", "학", "하", "ㅎ", ""]);
  assert.deepEqual(backspaces("왜"), ["오", "ㅇ", ""]);
  assert.deepEqual(backspaces("값"), ["갑", "가", "ㄱ", ""]);
  assert.deepEqual(backspaces("의"), ["으", "ㅇ", ""]);
  assert.deepEqual(backspaces("밖"), ["바", "ㅂ", ""]);
});

test("a final consonant moves to the vowel after it", () => {
  assert.deepEqual(
    [..."rkrk"].map((_, i, all) => press(all.slice(0, i + 1).join("")).text),
    ["ㄱ", "가", "각", "가가"],
  );
  assert.equal(press("ekfrl").text, "달기");
  assert.equal(press("rkqtl").text, "갑시");
  assert.equal(press("qkRk").text, "바까", "ㄲ is one key and moves whole");
  assert.equal(press("dksgk").text, "안하", "only the ㅎ of ㄶ moves");
});

test("letters that cannot join stay apart", () => {
  assert.equal(press("rkE").text, "가ㄸ");
  assert.equal(press("rkEk").text, "가따");
  assert.equal(press("rkQk").text, "가빠");
  assert.equal(press("rksr").text, "간ㄱ");
  assert.equal(press("rr").text, "ㄱㄱ");
  assert.equal(press("kk").text, "ㅏㅏ");
  assert.equal(press("rkkk").text, "가ㅏㅏ");
  assert.equal(press("k").text, "ㅏ");
});

test("letters on their own, as the alphabet lessons ask for", () => {
  for (const [keys, letter] of [["hk", "ㅘ"], ["nj", "ㅝ"], ["nl", "ㅟ"], ["ml", "ㅢ"], ["R", "ㄲ"], ["z", "ㅋ"]]) {
    assert.equal(press(keys!).text, letter);
  }
  assert.deepEqual(backspaces("ㅘ"), ["ㅗ", ""]);
  assert.equal(press("dhk").text, "와");
});

test("in the middle of a text", () => {
  const fixed = press("r", { text: "하생", caret: 1 });
  assert.deepEqual(fixed, { text: "학생", caret: 1 });
  // The same key starts a syllable instead, once a vowel follows it.
  assert.deepEqual(press("rh", { text: "하생", caret: 1 }), { text: "하고생", caret: 2 });
  assert.deepEqual(press("sms", { text: "저 학생", caret: 1 }), { text: "저는 학생", caret: 2 });
  assert.deepEqual(press("gk", { text: "생", caret: 0 }), { text: "하생", caret: 1 });
  assert.deepEqual(eraseJamo("학생", 1), { start: 0, end: 1, insert: "하" });
  assert.equal(eraseJamo("학생", 0), null);
});

test("a selection is replaced", () => {
  assert.deepEqual(typeJamo("저는 학생", 0, 5, "ㅎ"), { start: 0, end: 5, insert: "ㅎ" });
  assert.deepEqual(typeJamo("가나다", 1, 3, "ㅎ"), { start: 0, end: 3, insert: "갛" });
});

test("what is not Hangul is left to the browser", () => {
  for (const text of ["a", "1", " ", "?", "학".normalize("NFD"), "🙂"]) {
    assert.equal(eraseJamo(text, text.length), null, text);
  }
  assert.equal(press("rk", { text: "a", caret: 1 }).text, "a가");
  assert.equal(press("rk sk").text, "가 나");
});

test("every syllable comes apart and goes back together", () => {
  for (let code = 0xac00; code <= 0xd7a3; code++) {
    const char = String.fromCharCode(code);
    const back = backspaces(char);
    assert.equal(back.at(-1), "");
    let f: Field = { text: "", caret: 0 };
    const { onset, vowel, final } = lettersOf(char)!;
    for (const jamo of [onset, ...keysOf(vowel), ...keysOf(final)]) {
      f = apply(f, typeJamo(f.text, f.caret, f.caret, jamo));
    }
    assert.equal(f.text, char);
  }
});

test("the keyboard has every key once, and no key but its own", () => {
  const keys = KEY_ROWS.flat();
  assert.equal(new Set(keys.map((k) => k.code)).size, 26);
  assert.equal(new Set(keys.map((k) => k.plain)).size, 26);
  assert.equal(jamoAt("KeyQ", false), "ㅂ");
  assert.equal(jamoAt("KeyQ", true), "ㅃ");
  assert.equal(jamoAt("KeyA", true), "ㅁ");
  for (const code of ["Digit1", "Space", "Enter", "Comma", "", "Backspace"]) {
    assert.equal(jamoAt(code, false), undefined);
  }
});

test("a text as the keys that type it, and back", () => {
  assert.deepEqual(strokes("왜 닭?"), [..."ㅇㅗㅐㄷㅏㄹㄱ"]);
  for (const word of ["이", "왜", "예", "닭", "값", "꼬", "의", "있"]) assert.equal(compose(strokes(word)), word);
  assert.equal(compose(["ㅣ", "ㅇ"]), "ㅣㅇ", "letters that do not go together stay apart");
  assert.equal(allKeys.length, 33);
});
