import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import type { Exercise, Figure } from "./api.ts";
import { chartsBefore, stillMissed } from "./ear.ts";

/** Before which of a real lesson's sounds a chart comes, and its rows. */
async function charts(file: string): Promise<[number, string[]][]> {
  const lesson = JSON.parse(await readFile(`../content/hangul/${file}.json`, "utf8"));
  const picks = (lesson.exercises as Exercise[]).filter((e) => e.payload?.speak && e.kind === "pick");
  return chartsBefore(lesson.figures[0], picks.map((e) => e.payload!.choices!)).flatMap((figure, i) =>
    figure
      ? [[i, ((figure.data as { rows: ({ label: string } | string[])[] }).rows ?? []).map((r) => ("label" in r ? r.label : r[0]!))] as [number, string[]]]
      : [],
  );
}

test("each row of the vowels comes right before the first pair that needs it", async () => {
  assert.deepEqual(await charts("H01"), [
    [0, ["Basic"]],
    [8, ["Y-vowels"]],
    [12, ["Compound"]],
  ]);
});

test("a consonant is on the chart whatever vowel it is said with", async () => {
  assert.deepEqual(await charts("H02"), [
    [0, ["Basic"]],
    [3, ["Aspirated", "Tense"]],
  ]);
});

test("a table is shown whole, once, at the start", async () => {
  assert.deepEqual(await charts("H03"), [[0, ["k", "n", "t", "l", "m", "p", "ng"]]]);
});

test("a lesson with no chart, or one that has none of its letters, still runs", () => {
  assert.deepEqual(chartsBefore(undefined, [["아", "어"]]), [null]);
  const other = { id: "x", kind: "letters", title: "X", data: { rows: [{ label: "R", cells: [{ glyph: "ㅋ" }, { glyph: "ㅌ" }] }] } } as Figure;
  assert.deepEqual(chartsBefore(other, [["아", "어"], ["오", "우"]]), [other, null]);
});

test("still missed is what was wrong the last time it was asked", () => {
  const turns = (...of: string[]) => of.map((item, again) => ({ item, again }));
  assert.deepEqual(stillMissed(turns("a", "b", "c", "b", "c", "c"), [true, false, false, true, false, false]), ["c"]);
  // Left out because its sound would not play: no news, so what is known stands.
  assert.deepEqual(stillMissed(turns("a", "b", "b"), [null, false, null]), ["b"]);
  assert.deepEqual(stillMissed(turns("a"), []), []);
});
