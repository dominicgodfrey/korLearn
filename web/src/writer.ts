/**
 * Sends one run's answers and places to the server, in order. Only types are
 * imported, so `npm test` can run it as is; study.ts gives it the real server.
 */
import type { AttemptInput } from "./api";

export type AnswerInput = Omit<AttemptInput, "sessionId" | "key" | "snapshot">;

/** What the writer needs of the server. */
export interface Server {
  start: () => Promise<number>;
  attempt: (a: AttemptInput) => Promise<unknown>;
  place: (sessionId: number, snapshot: unknown) => Promise<unknown>;
  end: (sessionId: number) => Promise<{ score: number | null }>;
  /** Whether a refused request may go through if it is simply sent again. */
  mayPass: (e: unknown) => boolean;
  /** Whether a refusal says that the session has ended already. */
  isEnded: (e: unknown) => boolean;
}

/** Told how saving is going, for the run to show. */
export interface Trouble {
  /** An answer held back until the server takes it, or null once it has. */
  waiting: (e: unknown) => void;
  /** An answer the server refused, which is lost for good. */
  lost: (e: unknown) => void;
}

interface Write {
  attempt?: AnswerInput & { key: string };
  /** Where the run stands after this. Null gives the run up. */
  place?: unknown;
}

/** The longest a request goes unanswered before that is said. */
const NO_REPLY_MS = 4000;

/**
 * An answer and the place it leads to are one write, saved by the server
 * together or not at all, so a run picked up again never repeats an answer the
 * server has.
 *
 * Writes go one at a time, so attempts reach the server in the order they were
 * made and the last one has landed before the session ends. Firing them in
 * parallel loses the final answer to a race with the end, and scrambles the
 * order that decides which try at an item was the first.
 */
export class Writer {
  private readonly server: Server;
  private readonly trouble: Trouble;
  private readonly wait: (ms: number) => Promise<void>;
  private readonly patience: number;
  private id: number | null;
  /** Everything not yet known to be saved, oldest first. */
  private readonly queue: Write[] = [];
  /** The one the server has right now, which outlives the page by itself. */
  private inFlight: Write | null = null;
  /** The head has been tried, so its contents are settled. */
  private headTried = false;
  private chain: Promise<unknown> = Promise.resolve();
  private ending: Promise<{ score: number | null } | null> | null = null;
  /** Cuts short the wait before the next try, while there is one. */
  private wake: (() => void) | null = null;
  /** Those to tell when a try is turned away. */
  private refused: (() => void)[] = [];

  constructor(
    server: Server,
    /** The session to go on with, for a run picked up again. */
    sessionId: number | null,
    trouble: Trouble,
    wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    patience = NO_REPLY_MS,
  ) {
    this.server = server;
    this.id = sessionId;
    this.trouble = trouble;
    this.wait = wait;
    this.patience = patience;
  }

  /** Something has been refused for now, or not answered, and is still to be saved. */
  stuck = false;

  /** Whether the run has a session, or is about to. */
  private get begun() {
    return this.id !== null || this.queue.length > 0;
  }

  record(attempt: AnswerInput, place: unknown) {
    this.push({ attempt: { ...attempt, key: newKey() }, place });
  }

  /**
   * Saves a move that answered nothing. Before the first answer there is no
   * session to save it on and nothing yet to lose, unless the move `keeps` a
   * mark: then it starts the session as an answer would. Only the latest place
   * matters, so one still waiting is replaced rather than added to.
   */
  move(place: unknown, keeps = false) {
    if (!this.begun && !keeps) return;
    const last = this.queue.at(-1);
    if (last && !(this.queue.length === 1 && this.headTried)) last.place = place;
    else this.push({ place });
  }

  /**
   * Whether an answer would be lost if the page went now: the server cannot take
   * it, or there is no session yet to hand it over to.
   */
  get atRisk(): boolean {
    return this.stuck || (this.id === null && this.queue.some((w) => w.attempt));
  }

  /** Resolves once everything handed over so far is saved, or lost. */
  settled(): Promise<unknown> {
    return this.chain;
  }

  /**
   * Sends what is held back now rather than when its wait is over, because
   * someone is about to read what it changes. Resolves as `settled` does, or as
   * soon as the server turns it away once more, which says it is still down.
   */
  hurry(): Promise<unknown> {
    const refused = new Promise<void>((r) => this.refused.push(r));
    this.wake?.();
    return Promise.race([this.chain, refused]);
  }

  /**
   * Ends the session and returns its score, or null if nothing was answered.
   * Asking twice is the same as asking once: a second end would be refused, and
   * reported as a failure of a session that ended fine.
   */
  finish(): Promise<{ score: number | null } | null> {
    this.ending ??= (async () => {
      await this.chain;
      const id = this.id;
      if (id === null) return null;
      try {
        return await this.persist(() => this.server.end(id));
      } catch (e) {
        // Already ended means the answers are saved; only the score is not in
        // hand. That is a success, not something to show in red.
        if (this.server.isEnded(e)) return { score: null };
        this.trouble.lost(e);
        return null;
      }
    })();
    return this.ending;
  }

  /**
   * The page is going away: hands over everything still waiting at once. Order
   * is lost, so only one of them carries the place, the newest, and the server
   * keeps that over an older one still on its way: see Snapshot in place.ts. If the page
   * comes back after all the queue carries on, and the server knows each answer
   * it has already seen by its key.
   */
  flush() {
    const id = this.id;
    if (id === null) return;
    const rest = this.queue.filter((w) => w !== this.inFlight);
    const place = rest.filter((w) => w.place !== undefined).at(-1)?.place;
    const ignore = () => {};
    const answers = rest.flatMap((w) => w.attempt ?? []);
    answers.forEach((a, i) => {
      const snapshot = i === answers.length - 1 ? place : undefined;
      this.server.attempt({ ...a, sessionId: id, snapshot }).catch(ignore);
    });
    if (answers.length === 0 && place !== undefined) this.server.place(id, place).catch(ignore);
  }

  private push(write: Write) {
    this.queue.push(write);
    this.chain = this.chain.then(async () => {
      try {
        // Held at the head of the queue while it is retried, so the answers
        // after it wait and the order, and with it "first try", stays true.
        await this.persist(() => this.send(write));
      } catch (e) {
        // A lost answer must not interrupt studying, or stop the ones after it.
        // A lost place costs nothing now, and the next answer brings a new one.
        if (write.attempt) this.trouble.lost(e);
      }
      this.queue.shift();
      this.headTried = false;
    });
  }

  private async send(write: Write) {
    this.headTried = true;
    // Created by the first answer on purpose: opening a module and backing out
    // should leave nothing behind.
    const id = (this.id ??= await this.server.start());
    this.inFlight = write;
    try {
      if (write.attempt) {
        await this.server.attempt({ ...write.attempt, sessionId: id, snapshot: write.place });
      } else {
        await this.server.place(id, write.place);
      }
    } finally {
      this.inFlight = null;
    }
  }

  private async persist<T>(send: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      // Stopped, a server refuses at once. Frozen, it says nothing at all.
      const silent = setTimeout(() => this.hold(new TypeError("no reply")), this.patience);
      try {
        const result = await send();
        this.stuck = false;
        this.trouble.waiting(null);
        return result;
      } catch (e) {
        if (!this.server.mayPass(e)) {
          this.stuck = false;
          this.trouble.waiting(null);
          throw e;
        }
        clearTimeout(silent);
        this.hold(e);
        await new Promise<void>((next) => {
          this.wake = next;
          void this.wait(Math.min(500 * 2 ** tries, 4000)).then(next);
        });
        this.wake = null;
      } finally {
        clearTimeout(silent);
      }
    }
  }

  /** What is being sent has to wait: says so, and stops anyone waiting for it. */
  private hold(e: unknown) {
    this.stuck = true;
    this.trouble.waiting(e);
    for (const tell of this.refused.splice(0)) tell();
  }
}

/** Names one answer. Unique within its session is all it has to be. */
function newKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
