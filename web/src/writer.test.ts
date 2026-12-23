import assert from "node:assert/strict";
import { test } from "node:test";

import type { AttemptInput } from "./api.ts";
import { Writer, type AnswerInput, type Server } from "./writer.ts";

class Down extends Error {}
class Refused extends Error {}
class Ended extends Error {}

const answer = (itemId: number): AnswerInput => ({
  itemType: "vocab",
  itemId,
  stage: "flip",
  correct: true,
  originalCorrect: true,
  userAnswer: "",
  elapsedMs: 0,
});

/**
 * A server that keeps what it is sent the way the real one does: an answer and
 * its place together, and an answer with a key it has seen only once.
 */
function fake(
  sessionId: number | null = null,
  wait: (ms: number) => Promise<void> = async () => {},
  patience?: number,
) {
  const kept: AttemptInput[] = [];
  const log: string[] = [];
  const s = {
    kept,
    log,
    place: undefined as unknown,
    sessions: 0,
    /** Thrown by the next requests, in order; "after" ones do their work first. */
    failures: [] as { error: Error; after?: boolean }[],
    /** Holds up the requests made while it is set. */
    slow: null as Promise<void> | null,
    waiting: null as unknown,
    lost: null as unknown,
  };
  async function request<T>(work: () => T): Promise<T> {
    if (s.slow) await s.slow;
    const failure = s.failures.shift();
    if (failure && !failure.after) throw failure.error;
    const result = work();
    await null;
    if (failure) throw failure.error;
    return result;
  }
  const server: Server = {
    start: () => request(() => (log.push("start"), 100 + ++s.sessions)),
    attempt: (a) =>
      request(() => {
        if (a.snapshot !== undefined) s.place = a.snapshot;
        if (kept.some((k) => k.key === a.key)) return;
        kept.push(a);
        log.push(`answer ${a.itemId}`);
      }),
    place: (_, snapshot) => request(() => (log.push("place"), (s.place = snapshot))),
    end: () => request(() => (log.push("end"), { score: 1 })),
    mayPass: (e) => e instanceof Down,
    isEnded: (e) => e instanceof Ended,
  };
  const trouble = {
    waiting: (e: unknown) => (s.waiting = e),
    lost: (e: unknown) => (s.lost = e),
  };
  const writer = new Writer(server, sessionId, trouble, wait, patience);
  return { s, writer };
}

test("a session starts with the first answer, not before", async () => {
  const { s, writer } = fake();
  writer.move("read the example");
  await writer.settled();
  assert.deepEqual(s.log, []);
  assert.equal(await writer.finish(), null);

  const next = fake();
  next.writer.record(answer(1), "one");
  next.writer.record(answer(2), "two");
  assert.deepEqual(await next.writer.finish(), { score: 1 });
  assert.deepEqual(next.s.log, ["start", "answer 1", "answer 2", "end"]);
  assert.equal(next.s.place, "two");
});

test("a run picked up goes on in its own session", async () => {
  const { s, writer } = fake(7);
  writer.move("next");
  writer.record(answer(1), "one");
  await writer.settled();
  assert.deepEqual(s.log, ["place", "answer 1"]);
  assert.equal(s.kept[0]!.sessionId, 7);
});

test("only the latest of the places still waiting is sent", async () => {
  const { s, writer } = fake(7);
  writer.record(answer(1), "one");
  writer.move("two");
  writer.move("three");
  await writer.settled();
  assert.deepEqual(s.log, ["answer 1"]);
  assert.equal(s.place, "three");
});

test("a dropped connection holds everything, in order", async () => {
  const { s, writer } = fake();
  s.failures = [{ error: new Down() }, { error: new Down() }];
  writer.record(answer(1), "one");
  await Promise.resolve();
  writer.record(answer(2), "two");
  writer.move("three");
  await writer.settled();
  assert.deepEqual(s.log, ["start", "answer 1", "answer 2"]);
  assert.equal(s.place, "three");
  assert.equal(s.waiting, null);
  assert.equal(s.lost, null);
});

test("an answer whose reply was lost is kept once", async () => {
  const { s, writer } = fake(7);
  s.failures = [{ error: new Down(), after: true }];
  writer.record(answer(1), "one");
  await writer.settled();
  assert.deepEqual(s.log, ["answer 1"]);
});

test("a refused answer is reported and the next still goes; a refused place is not", async () => {
  const { s, writer } = fake(7);
  s.failures = [{ error: new Refused() }];
  writer.move("elsewhere");
  await writer.settled();
  assert.equal(s.lost, null);

  s.failures = [{ error: new Refused() }];
  writer.record(answer(1), "one");
  writer.record(answer(2), "two");
  await writer.settled();
  assert.ok(s.lost instanceof Refused);
  assert.deepEqual(s.kept.map((a) => a.itemId), [2]);
  assert.equal(s.place, "two");
});

test("ending twice asks once, and a session ended elsewhere is no failure", async () => {
  const { s, writer } = fake(7);
  s.failures = [{ error: new Ended() }];
  assert.deepEqual(await Promise.all([writer.finish(), writer.finish()]), [
    { score: null },
    { score: null },
  ]);
  assert.equal(s.lost, null);
});

test("a page going away hands over what is waiting, and may come back", async () => {
  const { s, writer } = fake(7);
  // Down, so the first is being retried with two more behind it.
  s.failures = [{ error: new Down() }];
  writer.record(answer(1), "one");
  writer.record(answer(2), "two");
  writer.move("two and a half");
  writer.record(answer(3), "three");
  writer.flush();
  assert.deepEqual(s.kept.map((a) => a.itemId), [2, 3], "the first met the server while it was down");
  assert.equal(s.place, "three");
  // Back again: the queue carries on, and nothing is kept twice.
  await writer.settled();
  assert.deepEqual(s.kept.map((a) => a.itemId).sort(), [1, 2, 3]);
  assert.equal(s.place, "three");
});

test("the first answer is at risk until there is a session to hand it over to", async () => {
  const { s, writer } = fake();
  assert.equal(writer.atRisk, false);
  let land = () => {};
  s.slow = new Promise<void>((r) => (land = r));
  writer.record(answer(1), "one");
  assert.equal(writer.atRisk, true);
  s.slow = null;
  land();
  await writer.settled();
  writer.record(answer(2), "two");
  assert.equal(writer.atRisk, false, "the page hands it over as it goes");
});

test("giving a run up clears its place after the answers before it", async () => {
  const { s, writer } = fake(7);
  writer.record(answer(1), "one");
  writer.move(null);
  await writer.settled();
  assert.deepEqual(s.log, ["answer 1"]);
  assert.equal(s.place, null);
});

test("a move that keeps a mark starts the session itself", async () => {
  const { s, writer } = fake();
  writer.move("first sentence marked", true);
  writer.record(answer(1), "second");
  await writer.settled();
  assert.deepEqual(s.log, ["start", "place", "answer 1"]);
  assert.equal(s.place, "second");
});

test("hurrying sends what is held at once, and all that waits behind it", async () => {
  // A wait that never ends by itself.
  const { s, writer } = fake(7, () => new Promise(() => {}));
  s.failures = [{ error: new Down() }];
  writer.record(answer(1), "one");
  writer.record(answer(2), "two");
  await new Promise((r) => setTimeout(r));
  assert.equal(writer.stuck, true);
  assert.deepEqual(s.log, []);
  await writer.hurry();
  assert.deepEqual(s.log, ["answer 1", "answer 2"]);
  assert.equal(s.place, "two");
  assert.equal(writer.stuck, false);
});

test("hurrying a server that is still down does not wait for it", async () => {
  const { s, writer } = fake(7, () => new Promise(() => {}));
  s.failures = [{ error: new Down() }, { error: new Down() }];
  writer.record(answer(1), "one");
  await new Promise((r) => setTimeout(r));
  await writer.hurry();
  assert.deepEqual(s.log, []);
  assert.equal(writer.stuck, true);
  // And asked once more, once it is back, it goes through.
  await writer.hurry();
  assert.deepEqual(s.log, ["answer 1"]);
});

test("a server that says nothing at all is a server that is down", async () => {
  const { s, writer } = fake(7, undefined, 5);
  let thaw = () => {};
  s.slow = new Promise<void>((r) => (thaw = r));
  writer.record(answer(1), "one");
  assert.equal(writer.atRisk, false);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(s.waiting instanceof TypeError);
  assert.equal(writer.atRisk, true, "closing the page now asks first");
  // It answers after all, and has not been asked twice.
  s.slow = null;
  thaw();
  await writer.settled();
  assert.equal(s.waiting, null);
  assert.equal(writer.atRisk, false);
  assert.deepEqual(s.log, ["answer 1"]);
});
