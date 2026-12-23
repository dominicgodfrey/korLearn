import assert from "node:assert/strict";
import { test } from "node:test";

import { allKeys } from "./hangul.ts";
import { blocksOf, buildForm, cutOf, tilesFor, unspaced } from "./tiles.ts";

const inOrder = <T>(items: readonly T[]) => items.slice();
const word = (korean: string, ...english: string[]) => ({ korean, english });
const LEXICON = [
  word("학생", "student"),
  word("한국", "Korea"),
  word("선생님", "teacher"),
  word("이름", "name"),
  word("네", "yes"),
  word("예", "yes (polite)"),
  word("아니요", "no"),
  word("사람", "person"),
];
type Word = (typeof LEXICON)[number];
const syllables = (w: Word, form: string, lexicon: Word[], shuffle = inOrder) =>
  tilesFor(w, form, { cut: "syllable", lexicon, letters: [], shuffle });
const letters = (w: Word, taught: Iterable<string>, lexicon: Word[] = [w], shuffle = inOrder) =>
  tilesFor(w, w.korean, { cut: "letter", lexicon, letters: taught, shuffle });
const extras = (tiles: string[], form: string) => {
  const left = [...tiles];
  for (const s of unspaced(form)) left.splice(left.indexOf(s), 1);
  return left;
};

test("which words are built", () => {
  assert.equal(buildForm("학생"), "학생");
  assert.equal(buildForm("비가 오다"), "비가 오다");
  assert.equal(buildForm("눈(이) 오다"), "눈이 오다");
  assert.equal(buildForm("안녕히 가세요/안녕히 계세요"), "안녕히 가세요");
  assert.equal(buildForm("네"), "네");
  for (const not of ["은/는", "~에", "ㅏ", "LG 텔레비전", "저는 한국어를 배우는 학생이에요"]) {
    assert.equal(buildForm(not), null, not);
  }
});

test("a word's tiles are its own and two to four taught ones that look like them", () => {
  const tiles = syllables(LEXICON[0]!, "학생", LEXICON);
  assert.deepEqual(tiles.slice(0, 2), ["학", "생"]);
  assert.deepEqual(tiles.slice(2), ["한", "선"], "one for each syllable, the nearest first");
  const long = "안녕하세요";
  assert.equal(extras(syllables(word(long, "hello"), long, LEXICON), long).length, 4);
});

test("a syllable used twice has two tiles", () => {
  const tiles = syllables(word("바나나", "banana"), "바나나", LEXICON);
  assert.equal(tiles.filter((t) => t === "나").length, 2);
  assert.equal(tiles.length, 6);
});

test("nothing else that is right can be spelled", () => {
  // 가마 is one tile from 가방 and means the same here.
  const bag = word("가방", "bag");
  const taught = [bag, word("가마", "bag (old)"), word("마음", "mind"), word("나무", "tree"), word("방", "room")];
  const tiles = syllables(bag, "가방", taught);
  assert.ok(!tiles.includes("마"), tiles.join());
  assert.equal(tiles.length, 4);

  // The other half of an entry that lists two.
  const bye = word("안녕히 가세요/안녕히 계세요", "goodbye");
  assert.ok(!syllables(bye, "안녕히 가세요", [bye, ...LEXICON]).includes("계"));
});

test("a first lesson with little to choose from still works", () => {
  assert.deepEqual(syllables(LEXICON[0]!, "학생", [LEXICON[0]!]), ["학", "생"]);
  assert.deepEqual(syllables(LEXICON[0]!, "학생", [LEXICON[0]!, word("네", "yes")]).length, 3);
});

/** What the first lesson has taught: the vowels, and the silent ㅇ. */
const VOWELS = [..."ㅇㅏㅑㅓㅕㅗㅛㅜㅠㅡㅣㅐㅒㅔㅖ"];

test("one syllable is built from its letters, and so is a word where the letters are taught", () => {
  assert.equal(cutOf("이", false), "letter");
  assert.equal(cutOf("학생", false), "syllable");
  assert.equal(cutOf("오이", true), "letter");
  assert.equal(cutOf("안녕하세요", true), "syllable");
  assert.deepEqual(blocksOf("왜", "letter"), [["ㅇ", "ㅗ", "ㅐ"]]);
  assert.deepEqual(blocksOf("닭 이", "letter"), [["ㄷ", "ㅏ", "ㄹ", "ㄱ"], ["ㅇ", "ㅣ"]]);
  assert.deepEqual(blocksOf("학생", "syllable"), [["학"], ["생"]]);
});

test("a word cut into letters gets a few that have been taught, the easily confused first", () => {
  const tiles = letters(word("이", "tooth"), VOWELS);
  assert.deepEqual(tiles.slice(0, 2), ["ㅇ", "ㅣ"]);
  assert.ok(tiles.includes("ㅡ"));
  assert.equal(tiles.length, 4);
  assert.match(letters(word("코", "nose"), allKeys).slice(2).join(""), /^[ㄱㄲ][ㅜㅛㅠ]$/);
  assert.equal(letters(word("토마토", "tomato"), allKeys).length, 9);
  assert.ok(letters(word("여우", "fox"), VOWELS).every((t) => VOWELS.includes(t)));
});

test("letters do not spell another right answer either", () => {
  const yes = { ...word("예", "yes"), accept: ["네"] };
  for (let at = 0; at < allKeys.length; at++) {
    const from = [...allKeys.slice(at), ...allKeys.slice(0, at)];
    const got = letters(yes, from);
    assert.ok(!(got.includes("ㄴ") && got.includes("ㅔ")), got.join());
  }
});

test("some things are never there to be spelled", () => {
  const turned = (by: number) => <T>(items: readonly T[]) => [...items.slice(by % items.length), ...items.slice(0, by % items.length)];
  const lexicon = [...LEXICON, ...["오이", "바다", "지도", "모자", "보통", "어머니", "미국", "병원", "신문", "시계", "발", "씨"].map((w) => word(w, w))];
  const spelled = (tiles: string[], want: string[]) => {
    const left = [...tiles];
    return want.every((s) => left.includes(s) && left.splice(left.indexOf(s), 1));
  };
  for (let by = 0; by < 60; by++) {
    for (const [korean, never] of [["아니요", "아니오"], ["지도", "보지"], ["모자", "자지"], ["어머니", "니미"], ["병원", "병신"], ["시계", "시발"], ["시계", "시바"], ["모자", "좃"], ["지도", "좇"], ["문", "놈"], ["포도", "놈"], ["토마토", "놈"]] as const) {
      const w = word(korean, korean);
      assert.ok(!spelled(syllables(w, korean, lexicon, turned(by)), [...never]), `${korean} by syllable`);
      const jamo = letters(w, allKeys, lexicon, turned(by));
      assert.ok(!spelled(jamo, blocksOf(never, "letter").flat()), `${korean} by letter: ${jamo.join("")}`);
      assert.ok(jamo.length >= blocksOf(korean, "letter").flat().length + 2, `${korean} still has others: ${jamo.join("")}`);
    }
  }
});
