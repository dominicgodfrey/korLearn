// Types mirror the Go structs in internal/store and internal/lexicon. They are
// hand-written rather than generated: the surface is small, and a generator is
// a build step to maintain for a handful of shapes.
import { curled } from "./explain";

/** Every study module there can be. Their order in a lesson is in modules.ts. */
export type StudyMode =
  | "listen"
  | "vocab_flip"
  | "vocab_learn"
  | "grammar"
  | "speak"
  | "comprehension"
  | "conversation";

/** Every session mode: the chapter modules, plus practice and review, which span chapters. */
export type SessionMode = StudyMode | "skill_practice" | "review";

export interface Chapter {
  id: number;
  book: string;
  lessonNo: number;
  position: number;
  title: string;
  deadlineAt: string | null;
  counts: ChapterCounts;
  progress: ModuleProgress[];
}

export interface ModuleProgress {
  mode: StudyMode;
  sessions: number;
  lastEndedAt: string | null;
  bestScore: number | null;
}

export interface ChapterCounts {
  vocab: number;
  grammar: number;
  /** What the grammar step asks; what is told apart by ear is counted apart. */
  exercises: number;
  byEar: number;
  passages: number;
}

export type FigureKind = "letters" | "table" | "scene" | "tree" | "timeline";

export interface Figure {
  id: string;
  kind: FigureKind;
  title: string;
  caption?: string;
  data: unknown;
}

/** Extras an exercise can carry: a figure to answer from, a sound to listen to. */
export interface ExercisePayload {
  pairs?: [string, string][];
  source?: string;
  /** Id of a figure in the same chapter. */
  figure?: string;
  /** Korean to play; the prompt is answered from what is heard. */
  speak?: string;
  /** What a pick offers, in the order it is shown. */
  choices?: string[];
  /** Word tiles that do not belong in a sentence. */
  decoys?: string[];
}

export interface ChapterDetail extends Chapter {
  intro: string;
  figures: Figure[];
}

export interface LexiconWord {
  id: number;
  korean: string;
  english: string[];
  /** Other typed answers that are just as right. */
  accept: string[];
  pos: string;
  chapterPosition: number;
}

export interface LexiconPoint {
  id: number;
  slug: string;
  title: string;
  chapterPosition: number;
}

export interface Lexicon {
  position: number;
  words: LexiconWord[];
  grammar: LexiconPoint[];
}

export interface VocabItem {
  id: number;
  korean: string;
  english: string[];
  /** Other typed answers that are just as right. */
  accept: string[];
  /** The word as it is really said, 안녕하세요. for 안녕하다. Null for as it stands. */
  say: { korean: string; english: string } | null;
  /** Never said by itself, like 씨. */
  notAlone: boolean;
  pos: string;
  speechLevel: string;
  irregular: string | null;
  notes: string;
  /** Typed right at least once before, in any run. */
  typedBefore: boolean;
}

export interface GrammarPoint {
  id: number;
  slug: string;
  title: string;
  explanation: string;
  exampleKorean: string;
  exampleEnglish: string;
}

/** "sentence" is a whole one to put into Korean: the prompt is its English. */
export type ExerciseKind = "fill_blank" | "matching" | "pick" | "sentence";

export interface Exercise {
  id: number;
  kind: ExerciseKind;
  /** Empty when the exercise is not attributed to a grammar point. */
  grammarPointSlug: string;
  prompt: string;
  answer: string[];
  payload: ExercisePayload | null;
  /** What a fill-in-the-blank sentence means; empty where the lesson does not say. */
  english: string;
}

export interface PassageQuestion {
  id: number;
  q: string;
  reference: string;
  grammarPoints: string[];
}

export interface Passage {
  id: number;
  korean: string;
  questions: PassageQuestion[];
}

/** One word or pattern the learner can do now. */
export interface CanItem {
  text: string;
  /** Whether today is the first day it was true. */
  new: boolean;
}

/** What the learner can do now, newest first. The server says what counts. */
export interface Can {
  read: CanItem[];
  write: CanItem[];
  say: CanItem[];
  hear: CanItem[];
}

export interface CalendarDay {
  /** YYYY-MM-DD. Days with no practice are absent, not zero. */
  day: string;
  sessions: number;
  /** Leaves out one carried over midnight, so days add up to sessions. */
  newSessions: number;
  attempts: number;
  items: number;
  /** Adds up the items' results; a word picked right but misspelled is half. */
  correct: number;
  accuracy: number;
}

/**
 * Which rung of the mastery ladder an attempt was made on. "spoken" is said out
 * loud and marked by the learner, so it is never worth what typing is.
 */
export type Stage = "flip" | "mc" | "tiles" | "typed" | "spoken";

/**
 * What is recorded as typed when the learner said "I don't know". Nothing
 * typed cannot be checked, so a typed attempt with an empty answer is always
 * this and never a wrong answer. It was a blank before the button existed too.
 */
export const DONT_KNOW = "";

export interface AttemptInput {
  sessionId: number;
  itemType: "vocab" | "exercise" | "passage_question" | "grammar_point";
  itemId: number;
  stage: Stage;
  correct: boolean;
  /** The grader's verdict before any manual override. */
  originalCorrect: boolean;
  /** What was chosen or typed; on a typed attempt, DONT_KNOW when given up on. */
  userAnswer: string;
  elapsedMs: number;
  /** The grader's rubric as JSON, stored on the attempt so the dashboard can
   *  aggregate error categories later. Absent for self-graded answers. */
  rubric?: string;
  /** Names this answer, so one sent twice is kept once. */
  key: string;
  /** Where the run stands after it, saved with it. See place.ts. */
  snapshot?: unknown;
}

/** What a run is of: a module of a lesson, or practice, maybe for one skill. */
export interface RunScope {
  mode: SessionMode;
  chapterId?: number;
  skill?: string;
}

/** A run left part way. The snapshot is what place.ts packed. */
export interface OpenRun {
  sessionId: number;
  mode: SessionMode;
  snapshot: unknown;
}

export interface Rubric {
  comprehension: boolean;
  grammarIssues: string[];
  vocabIssues: string[];
  corrected: string;
  /** 0 wrong, 1 understood but badly written, 2 minor errors, 3 correct. */
  score: number;
}

export type SkillKind = "grammar" | "form" | "vocab" | "listening" | "script";
export type SkillStatus = "untested" | "weak" | "shaky" | "solid";

export interface SkillMastery {
  skill: string;
  mastery: number;
  evidence: number;
  attempts: number;
  /** How many of the attempts were wrong. */
  misses: number;
  status: SkillStatus;
  lastAt: string | null;
  /** Something was missed the last time it came up, not so long ago. */
  unmended: boolean;
}

export interface Skill {
  id: string;
  kind: SkillKind;
  title: string;
  summary: string;
  source: string;
  chapterId: number | null;
  position: number;
  book: string;
  lessonNo: number;
  requires: string[];
  items: number;
  mastery: SkillMastery;
}

/**
 * One thing to work on: a skill in trouble, one with a miss not yet put right, or
 * an untried one that might be under the trouble.
 */
export interface Finding {
  kind: "root" | "missed" | "probe";
  skill: SkillMastery;
  explains: string[];
  score: number;
}

export interface SkillMap {
  skills: Skill[];
  diagnosis: Finding[];
}

export interface ItemRecord {
  attempts: number;
  correct: number;
  lastCorrect: boolean | null;
  lastAt: string | null;
}

export interface SkillItem {
  itemType: "vocab" | "exercise" | "passage_question";
  itemId: number;
  chapterId: number;
  text: string;
  primary: boolean;
  record: ItemRecord;
}

/** An exercise, or a vocab word drilled as typed recall (kind "recall"). */
export interface PracticeItem {
  itemType: "vocab" | "exercise";
  itemId: number;
  chapterId: number;
  kind: ExerciseKind | "recall";
  prompt: string;
  answer: string[];
  /** For a word: what else is right beside its headword. */
  accept: string[];
  payload: ExercisePayload | null;
  /** As on an exercise. */
  english: string;
  primary: boolean;
}

export interface PracticeStep {
  skill: string;
  reason: "foundation" | "target" | "weak spot" | "missed" | "check" | "follow-up";
  title: string;
  mastery: SkillMastery;
  items: PracticeItem[];
}

export interface Practice {
  steps: PracticeStep[];
}

/** What is due today. What comes next in the lesson is worked out in lesson.ts. */
export interface Today {
  /** Words and patterns due, and how many of them the next review asks. */
  due: number;
  review: number;
  /** How many of those due are patterns. */
  duePatterns: number;
  /** The first day after today with anything due, YYYY-MM-DD. */
  nextDue: string | null;
  /** The lesson most recently studied. */
  lessonId: number | null;
  /** When a review was last finished. */
  reviewedAt: string | null;
}

/** What a review asks about one thing: a word to type, or an exercise of a pattern. */
export type ReviewItem =
  | { word: VocabItem; exercise?: undefined }
  | { word?: undefined; exercise: PracticeItem & { kind: ExerciseKind } };

/** The questions of a review, by id. */
export interface ReviewIds {
  words: number[];
  exercises: number[];
}

/**
 * A failed request. The server answers errors as `{error: string}`, so the
 * message is worth keeping; the status is kept too, so a caller can tell "no
 * such chapter" (404) or "already ended" (409) apart from a real failure
 * without matching on wording.
 */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Whether an error is the server saying the thing asked for does not exist. */
export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  return new ApiError(res.status, body?.error ?? `${res.status} ${res.statusText}`);
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path);
  if (!res.ok) throw await failure(res);
  return read<T>(res);
}

/** Everything a lesson says comes in here, so here is where it is set for reading. */
async function read<T>(res: Response): Promise<T> {
  return JSON.parse(await res.text(), (_, value: unknown) =>
    typeof value === "string" ? curled(value) : value,
  ) as T;
}

async function send(method: "POST" | "PUT", path: string, body: unknown): Promise<Response> {
  const text = JSON.stringify(body);
  const res = await fetch(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: text,
    // An answer given just before the page closes still arrives. Browsers
    // refuse a keepalive body past 64 KB, and Korean is three bytes a letter.
    keepalive: text.length < 20_000,
  });
  if (!res.ok) throw await failure(res);
  return res;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  return read<T>(await send("POST", path, body));
}

/**
 * Which optional background services are up. An older binary answers only
 * `{status}`, so a missing field means "assume it works" — each caller still
 * degrades on its own if a request then fails.
 */
export interface Health {
  status: string;
  grader?: boolean;
  tts?: boolean;
  /** Every listening drill can be played, not just some words. */
  listening?: boolean;
}

export const api = {
  health: () => get<Health>("/api/health"),

  chapters: () => get<Chapter[]>("/api/chapters"),
  chapter: (id: number) => get<ChapterDetail>(`/api/chapters/${id}`),
  lexicon: (id: number) => get<Lexicon>(`/api/chapters/${id}/lexicon`),
  vocab: (id: number) => get<VocabItem[]>(`/api/chapters/${id}/vocab`),
  grammar: (id: number) => get<GrammarPoint[]>(`/api/chapters/${id}/grammar`),
  exercises: (id: number) => get<Exercise[]>(`/api/chapters/${id}/exercises`),
  passages: (id: number) => get<Passage[]>(`/api/chapters/${id}/passages`),

  skills: () => get<SkillMap>("/api/skills"),
  practice: (skill: string | undefined, audio: boolean) => {
    const q = new URLSearchParams();
    if (skill) q.set("skill", skill);
    if (!audio) q.set("audio", "0");
    return get<Practice>(`/api/practice?${q}`);
  },
  /** Everything that can drill a skill, ready to be asked. */
  skillPractice: (slug: string) =>
    get<PracticeItem[]>(`/api/skills/${encodeURIComponent(slug)}/practice`),
  skillItems: (slug: string) => get<SkillItem[]>(`/api/skills/${encodeURIComponent(slug)}/items`),
  today: () => get<Today>("/api/today"),
  /** What is due for review, or the questions named, due or not. */
  review: (ids?: ReviewIds) =>
    get<ReviewItem[]>(`/api/review${ids ? `?words=${ids.words.join(",")}&exercises=${ids.exercises.join(",")}` : ""}`),
  can: () => get<Can>("/api/stats/can"),
  calendar: (from: string) => get<CalendarDay[]>(`/api/stats/calendar?from=${from}`),

  /**
   * Grades one typed answer. Rejects (503) when no local model is running,
   * which is a normal state — callers fall back to self-assessment rather
   * than treating it as an error, and never show the rejection's text.
   */
  grade: (questionId: number, answer: string) =>
    post<Rubric>("/api/grade", { questionId, answer }),

  startSession: ({ mode, chapterId, skill }: RunScope) =>
    post<{ id: number }>("/api/sessions", { mode, chapterId, skill }),
  /** Runs that can be picked up: a lesson's, or those of practice for a skill. */
  openRuns: ({ chapterId, skill }: Omit<RunScope, "mode">) => {
    const q = new URLSearchParams();
    if (chapterId) q.set("chapterId", String(chapterId));
    if (skill) q.set("skill", skill);
    return get<OpenRun[]>(`/api/sessions/open?${q}`);
  },
  /** Moves a run's saved place; null means it is not to be picked up. */
  savePlace: (id: number, snapshot: unknown) =>
    send("PUT", `/api/sessions/${id}/snapshot`, snapshot),
  recordAttempt: (a: AttemptInput) => post<{ id: number }>("/api/attempts", a),
  endSession: (id: number) =>
    post<{ id: number; score: number | null; endedAt: string }>(`/api/sessions/${id}/end`, {}),

  /** The audio endpoint 503s when no sidecar is running; callers degrade. */
  ttsURL: (text: string) => `/api/tts?text=${encodeURIComponent(text)}`,
};
