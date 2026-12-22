// Types mirror the Go structs in internal/store and internal/lexicon. They are
// hand-written rather than generated: the surface is small, and a generator is
// a build step to maintain for a handful of shapes.

/** One study module. Order matters — this is the order the flow chains them. */
export const STUDY_MODES = [
  "vocab_flip",
  "vocab_learn",
  "grammar",
  "comprehension",
  "conversation",
] as const;

export type StudyMode = (typeof STUDY_MODES)[number];

/** Every session mode: the chapter modules, plus cross-chapter skill practice. */
export type SessionMode = StudyMode | "skill_practice";

export interface Chapter {
  id: number;
  book: string;
  lessonNo: number;
  position: number;
  title: string;
  deadlineAt: string | null;
  vocabCount: number;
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
  exercises: number;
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
}

export interface ChapterDetail extends Chapter {
  intro: string;
  figures: Figure[];
  counts: ChapterCounts;
  progress: ModuleProgress[];
}

export interface LexiconWord {
  id: number;
  korean: string;
  english: string[];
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
  pos: string;
  speechLevel: string;
  irregular: string | null;
  notes: string;
}

export interface GrammarPoint {
  id: number;
  slug: string;
  title: string;
  explanation: string;
  exampleKorean: string;
  exampleEnglish: string;
}

export type ExerciseKind = "fill_blank" | "matching";

export interface Exercise {
  id: number;
  kind: ExerciseKind;
  /** Empty when the exercise is not attributed to a grammar point. */
  grammarPointSlug: string;
  prompt: string;
  answer: string[];
  payload: ExercisePayload | null;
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

export interface ChapterGrade {
  chapterId: number;
  position: number;
  title: string;
  sessions: number;
  /** Null until a session has been completed. */
  averageScore: number | null;
  bestScore: number | null;
  lastStudiedAt: string | null;
  deadlineAt: string | null;
}

export interface TrendPoint {
  sessionId: number;
  mode: StudyMode;
  endedAt: string;
  score: number;
}

export interface WeakItem {
  itemType: "vocab" | "exercise" | "passage_question";
  itemId: number;
  label: string;
  chapterId: number;
  attempts: number;
  correct: number;
  accuracy: number;
  lastMissedAt: string | null;
}

export interface WeakGrammarPoint {
  grammarPointId: number;
  slug: string;
  title: string;
  attempts: number;
  correct: number;
  accuracy: number;
}

export interface CalendarDay {
  /** YYYY-MM-DD. Days with no practice are absent, not zero. */
  day: string;
  sessions: number;
  /** Leaves out one carried over midnight, so days add up to sessions. */
  newSessions: number;
  attempts: number;
  items: number;
  correct: number;
  accuracy: number;
}

/** Which rung of the mastery ladder an attempt was made on. */
export type Stage = "flip" | "mc" | "typed";

/**
 * What is recorded as typed when the learner said "I don't know". Nothing
 * typed cannot be checked, so a typed attempt with an empty answer is always
 * this and never a wrong answer. It was a blank before the button existed too.
 */
export const DONT_KNOW = "";

export interface AttemptInput {
  sessionId: number;
  itemType: "vocab" | "exercise" | "passage_question";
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
  status: SkillStatus;
  lastAt: string | null;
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

export interface Finding {
  kind: "root" | "probe";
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

export interface MasteryPoint {
  day: string;
  mastery: number;
  evidence: number;
  status: SkillStatus;
}

/** An exercise, or a vocab word drilled as typed recall (kind "recall"). */
export interface PracticeItem {
  itemType: "vocab" | "exercise";
  itemId: number;
  chapterId: number;
  kind: ExerciseKind | "recall";
  prompt: string;
  answer: string[];
  payload: ExercisePayload | null;
  primary: boolean;
  record: ItemRecord;
}

export interface PracticeStep {
  skill: string;
  reason: "foundation" | "target" | "weak spot" | "check" | "follow-up";
  title: string;
  mastery: SkillMastery;
  items: PracticeItem[];
}

export interface Practice {
  steps: PracticeStep[];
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
  return (await res.json()) as T;
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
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

  chapterGrades: () => get<ChapterGrade[]>("/api/stats/chapters"),
  chapterTrend: (id: number) => get<TrendPoint[]>(`/api/chapters/${id}/trend`),
  weakItems: (limit = 10) => get<WeakItem[]>(`/api/stats/weak?limit=${limit}`),
  weakGrammar: (limit = 10) => get<WeakGrammarPoint[]>(`/api/stats/grammar?limit=${limit}`),
  skills: () => get<SkillMap>("/api/skills"),
  skillHistory: (slug: string) =>
    get<MasteryPoint[]>(`/api/skills/${encodeURIComponent(slug)}/history`),
  practice: (skill: string | undefined, audio: boolean) => {
    const q = new URLSearchParams();
    if (skill) q.set("skill", skill);
    if (!audio) q.set("audio", "0");
    return get<Practice>(`/api/practice?${q}`);
  },
  skillItems: (slug: string) => get<SkillItem[]>(`/api/skills/${encodeURIComponent(slug)}/items`),
  calendar: (from: string) => get<CalendarDay[]>(`/api/stats/calendar?from=${from}`),

  /**
   * Grades one typed answer. Rejects (503) when no local model is running,
   * which is a normal state — callers fall back to self-assessment rather
   * than treating it as an error, and never show the rejection's text.
   */
  grade: (questionId: number, answer: string) =>
    post<Rubric>("/api/grade", { questionId, answer }),

  startSession: (chapterId: number | null, mode: SessionMode) =>
    post<{ id: number }>("/api/sessions", { chapterId, mode }),
  recordAttempt: (a: AttemptInput) => post<{ id: number }>("/api/attempts", a),
  endSession: (id: number) =>
    post<{ id: number; score: number | null; endedAt: string }>(`/api/sessions/${id}/end`, {}),

  /** The audio endpoint 503s when no sidecar is running; callers degrade. */
  ttsURL: (text: string) => `/api/tts?text=${encodeURIComponent(text)}`,
};
