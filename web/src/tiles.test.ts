import assert from "node:assert/strict";
import { test } from "node:test";

import { buildForm, tilesFor, unspaced } from "./tiles.ts";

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
  for (const not of ["네", "은/는", "~에", "ㅏ", "LG 텔레비전", "저는 한국어를 배우는 학생이에요"]) {
    assert.equal(buildForm(not), null, not);
  }
});

test("a word's tiles are its own and two to four taught ones that look like them", () => {
  const tiles = tilesFor(LEXICON[0]!, "학생", LEXICON, inOrder);
  assert.deepEqual(tiles.slice(0, 2), ["학", "생"]);
  assert.deepEqual(tiles.slice(2), ["한", "선"], "one for each syllable, the nearest first");
  const long = "안녕하세요";
  assert.equal(extras(tilesFor(word(long, "hello"), long, LEXICON, inOrder), long).length, 4);
});

test("a syllable used twice has two tiles", () => {
  const tiles = tilesFor(word("바나나", "banana"), "바나나", LEXICON, inOrder);
  assert.equal(tiles.filter((t) => t === "나").length, 2);
  assert.equal(tiles.length, 6);
});

test("nothing else that is right can be spelled", () => {
  // 가마 is one tile from 가방 and means the same here.
  const bag = word("가방", "bag");
  const taught = [bag, word("가마", "bag (old)"), word("마음", "mind"), word("나무", "tree"), word("방", "room")];
  const tiles = tilesFor(bag, "가방", taught, inOrder);
  assert.ok(!tiles.includes("마"), tiles.join());
  assert.equal(tiles.length, 4);

  // The other half of an entry that lists two.
  const bye = word("안녕히 가세요/안녕히 계세요", "goodbye");
  assert.ok(!tilesFor(bye, "안녕히 가세요", [bye, ...LEXICON], inOrder).includes("계"));
});

test("a first lesson with little to choose from still works", () => {
  assert.deepEqual(tilesFor(LEXICON[0]!, "학생", [LEXICON[0]!], inOrder), ["학", "생"]);
  assert.deepEqual(tilesFor(LEXICON[0]!, "학생", [LEXICON[0]!, word("네", "yes")], inOrder).length, 3);
});
