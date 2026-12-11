import Dexie, { type EntityTable } from "dexie";

/* ------------------------------------------------------------------ */
/* Records                                                             */
/* ------------------------------------------------------------------ */

/** Industrial code colours. Every course is coded with one. */
export type CodeColor = "blue" | "yellow" | "red" | "green" | "violet" | "orange" | "grey";
export const CODE_COLORS: CodeColor[] = ["blue", "yellow", "red", "green", "violet", "orange", "grey"];

export type Engine = "offline" | "claude";

export interface Course {
  id: string;
  name: string;
  /** Short course code, e.g. "BIO 201". */
  code: string;
  color: CodeColor;
  createdAt: number;
}

export interface OutlineItem {
  title: string;
  page: number;
  level: number;
}

export interface DocRecord {
  id: string;
  /** Catalogue number, rendered FOL 001. Stable for the life of the document. */
  catalog: number;
  title: string;
  kind: "pdf" | "text";
  /** Where text documents came from. */
  origin?: "paste" | "file" | "recording" | "sample" | "youtube" | "photo" | "repo" | "focus";
  /** A code repository: where it came from (owner/repo@ref or a folder name) and how many files. */
  repo?: { source: string; files: number };
  /** A YouTube video: its id and the start time (seconds) of each transcript page. */
  video?: { youtubeId: string; starts: number[]; author?: string; timed: boolean };
  courseId?: string;
  createdAt: number;
  openedAt: number;
  pageCount: number;
  lastPage: number;
  wordCount: number;
  outline: OutlineItem[];
  status: "processing" | "ready" | "error";
  error?: string;
  /** Send the real PDF (with figures) to Claude instead of extracted text. */
  visualMode?: boolean;
  sample?: boolean;
  /** Pages read at least once (1-based page numbers). */
  readPages?: number[];
}

export interface PageRecord {
  /** `${docId}:${n}` */
  id: string;
  docId: string;
  n: number;
  text: string;
  headings: string[];
}

export interface FileRecord {
  docId: string;
  blob: Blob;
}

export interface Card {
  id: string;
  docId?: string;
  courseId?: string;
  /** Number within its document, rendered 003.041. */
  num: number;
  kind: "basic" | "cloze";
  front: string;
  back: string;
  page?: number;
  source: Engine | "manual";
  createdAt: number;
  suspended?: boolean;
  /* FSRS memory state, flattened for indexing */
  due: number;
  state: number;
  stability: number;
  difficulty: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  last_review?: number;
}

export interface ReviewRecord {
  id: string;
  cardId: string;
  docId?: string;
  rating: number;
  /** State before the review. */
  state: number;
  at: number;
  ms: number;
}

export type QuestionType = "mcq" | "tf" | "fill" | "short";

export interface Question {
  id: string;
  type: QuestionType;
  prompt: string;
  options?: string[];
  /** mcq: option index; tf: "true" | "false"; fill/short: reference answer. */
  answer: string;
  explanation?: string;
  page?: number;
  topic?: string;
}

export interface QuizSet {
  id: string;
  docId?: string;
  title: string;
  createdAt: number;
  source: Engine;
  questions: Question[];
}

export interface AttemptDetail {
  qid: string;
  given: string;
  correct: boolean;
  /** 0..1 partial credit for short answers. */
  score: number;
  feedback?: string;
}

export interface Attempt {
  id: string;
  quizId?: string;
  docId?: string;
  mode: "quiz" | "exam" | "match";
  at: number;
  ms: number;
  score: number;
  total: number;
  details: AttemptDetail[];
}

export interface Citation {
  docId: string;
  page: number;
  quote: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  citations?: Citation[];
  engine?: Engine;
  at: number;
  error?: boolean;
}

export type TutorMode = "answer" | "tutor" | "simple" | "coach";

export interface ChatThread {
  id: string;
  /** Undefined means "all my material". */
  docId?: string;
  title: string;
  mode: TutorMode;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
}

export interface Note {
  id: string;
  docId: string;
  title: string;
  markdown: string;
  kind: "cornell" | "outline" | "free";
  source: Engine | "manual";
  updatedAt: number;
}

export interface Exam {
  id: string;
  title: string;
  courseId?: string;
  /** Local midnight of the exam day, epoch ms. */
  date: number;
  docIds: string[];
  /** Target readiness 0..1. */
  target: number;
  createdAt: number;
}

export interface StudySession {
  id: string;
  kind: "focus" | "review" | "quiz" | "read";
  start: number;
  end: number;
  minutes: number;
  docId?: string;
}

export interface MapNode {
  id: string;
  label: string;
  page?: number;
  children: MapNode[];
}

/** One-page cheat sheet: the whole document on a single printable page. */
export interface CheatSheet {
  /** The one idea to remember if you remember nothing else. */
  core: string;
  blocks: { title: string; page?: number; lines: string[] }[];
  terms: { term: string; def: string; page?: number }[];
  formulas: { expr: string; note: string; page?: number }[];
  traps: string[];
  recall: string[];
}

export interface CheatSheetRecord extends CheatSheet {
  docId: string;
  source: Engine;
  createdAt: number;
}

export interface MindMapRecord {
  docId: string;
  root: MapNode;
  source: Engine;
  createdAt: number;
}

export interface KeyTerm {
  term: string;
  definition: string;
  page?: number;
}

export interface BreakdownSection {
  title: string;
  page: number;
  summary: string;
  points: string[];
}

export interface Breakdown {
  docId: string;
  engine: Engine;
  createdAt: number;
  tldr: string;
  overview: string;
  sections: BreakdownSection[];
  terms: KeyTerm[];
  examQuestions: string[];
}

/* Language texts */

export interface LangWord {
  /** The word exactly as it appears in the sentence. */
  w: string;
  /** Meaning here, in the reader's language. */
  g: string;
  /** Dictionary form. */
  l: string;
  /** Part of speech. */
  p: string;
  /** Reading or romanisation for non-Latin scripts. */
  r: string;
  /** Indices of the translation's words that render this word. */
  t: number[];
}

export interface LangSentence {
  src: string;
  tr: string;
  words: LangWord[];
}

export interface LangPara {
  src: string;
  heading?: boolean;
  sentences?: LangSentence[];
}

export interface LangText {
  id: string;
  title: string;
  /** Language code, e.g. es. */
  lang: string;
  /** The reader's language code. */
  native: string;
  form: string;
  level: string;
  topic: string;
  /** Words asked for. */
  target: number;
  paras: LangPara[];
  status: "writing" | "translating" | "ready" | "error";
  error?: string;
  /** Lemmas saved as flashcards. */
  saved: string[];
  sample?: boolean;
  createdAt: number;
  openedAt?: number;
}

/* Coding lessons */

export interface CodeTest {
  name: string;
  /** Assertion code in the lesson's language, run after the student's code. */
  code: string;
}

export interface CodeExercise {
  id: string;
  title: string;
  /** Markdown question. */
  prompt: string;
  starter: string;
  solution: string;
  tests: CodeTest[];
  hints: string[];
  /** SQL only: schema and rows created before the student's query. */
  setup?: string;
  difficulty: "warm-up" | "core" | "stretch";
}

export interface CodeChatTurn {
  role: "user" | "assistant";
  text: string;
}

export interface CodeLesson {
  id: string;
  title: string;
  lang: string;
  topic: string;
  /** Pasted notes or text pulled from a library document. */
  material: string;
  docId?: string;
  level: string;
  /** Markdown theory. */
  theory: string;
  exercises: CodeExercise[];
  /** Saved code and result per exercise. */
  work: Record<string, { code: string; passed: boolean; hintsShown?: number }>;
  chat: CodeChatTurn[];
  /** Theory clusters the student has finished. */
  theoryDone?: number[];
  status: "writing" | "ready" | "error";
  error?: string;
  sample?: boolean;
  createdAt: number;
}

/* Roadmaps */

export interface RoadmapCluster {
  title: string;
  /** Two or three sentences: what this cluster is about. */
  summary: string;
  pages?: { from: number; to: number };
  minutes: number;
  keyIdeas: string[];
  /** How to study it, as ordered steps. */
  approach: string[];
  /** A question to answer from memory before moving on. */
  checkpoint: string;
  checkpointAnswer: string;
  level: "foundation" | "core" | "advanced";
  /** 0-based indices of clusters to do first. */
  dependsOn: number[];
  /** "Teach me" lesson, generated on demand. */
  lesson?: string;
  lessonEngine?: Engine;
}

export type ClusterState = "todo" | "doing" | "done";

export interface Roadmap {
  id: string;
  docId?: string;
  subject: string;
  /** The student's own instructions for how to shape the roadmap. */
  instructions?: string;
  /** What the whole thing covers and how the clusters connect. */
  overview: string;
  /** Overall plan of attack. */
  strategy: string[];
  clusters: RoadmapCluster[];
  progress: Record<number, ClusterState>;
  engine: Engine;
  status: "building" | "ready" | "error";
  error?: string;
  note?: string;
  createdAt: number;
}

export interface KvRecord {
  key: string;
  value: unknown;
}

/* ------------------------------------------------------------------ */
/* Database                                                            */
/* ------------------------------------------------------------------ */

export const db = new Dexie("folio") as Dexie & {
  courses: EntityTable<Course, "id">;
  docs: EntityTable<DocRecord, "id">;
  pages: EntityTable<PageRecord, "id">;
  files: EntityTable<FileRecord, "docId">;
  cards: EntityTable<Card, "id">;
  reviews: EntityTable<ReviewRecord, "id">;
  quizzes: EntityTable<QuizSet, "id">;
  attempts: EntityTable<Attempt, "id">;
  threads: EntityTable<ChatThread, "id">;
  notes: EntityTable<Note, "id">;
  exams: EntityTable<Exam, "id">;
  sessions: EntityTable<StudySession, "id">;
  maps: EntityTable<MindMapRecord, "docId">;
  sheets: EntityTable<CheatSheetRecord, "docId">;
  breakdowns: EntityTable<Breakdown, "docId">;
  kv: EntityTable<KvRecord, "key">;
  texts: EntityTable<LangText, "id">;
  lessons: EntityTable<CodeLesson, "id">;
  roadmaps: EntityTable<Roadmap, "id">;
};

db.version(1).stores({
  courses: "id, name",
  docs: "id, catalog, courseId, openedAt, createdAt",
  pages: "id, docId, [docId+n]",
  files: "docId",
  cards: "id, docId, courseId, due, state, createdAt",
  reviews: "id, cardId, docId, at",
  quizzes: "id, docId, createdAt",
  attempts: "id, docId, at",
  threads: "id, docId, updatedAt",
  notes: "id, docId, updatedAt",
  exams: "id, date, courseId",
  sessions: "id, start, kind",
  maps: "docId",
  breakdowns: "docId",
  kv: "key",
});

db.version(2).stores({
  texts: "id, lang, createdAt",
});

db.version(3).stores({
  lessons: "id, lang, createdAt",
});

db.version(4).stores({
  roadmaps: "id, docId, createdAt",
});

db.version(5).stores({
  sheets: "docId",
});

export const uid = (): string =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** Next catalogue number for a new document. Never reused. */
export async function nextCatalog(): Promise<number> {
  return db.transaction("rw", db.kv, async () => {
    const rec = await db.kv.get("catalog");
    const next = (typeof rec?.value === "number" ? rec.value : 0) + 1;
    await db.kv.put({ key: "catalog", value: next });
    return next;
  });
}

export const fmtCatalog = (n: number): string => `FOL ${String(n).padStart(3, "0")}`;
export const fmtCardNum = (catalog: number | undefined, num: number): string =>
  catalog ? `${String(catalog).padStart(3, "0")}.${String(num).padStart(3, "0")}` : `C.${String(num).padStart(3, "0")}`;

export async function docPages(docId: string): Promise<PageRecord[]> {
  return db.pages.where("[docId+n]").between([docId, Dexie.minKey], [docId, Dexie.maxKey]).toArray();
}

/** Delete a document and everything generated from it. */
export async function deleteDoc(docId: string): Promise<void> {
  await db.transaction(
    "rw",
    [db.docs, db.pages, db.files, db.cards, db.reviews, db.quizzes, db.attempts, db.threads, db.notes, db.maps, db.sheets, db.breakdowns],
    async () => {
      await db.docs.delete(docId);
      await db.pages.where("docId").equals(docId).delete();
      await db.files.delete(docId);
      await db.cards.where("docId").equals(docId).delete();
      await db.reviews.where("docId").equals(docId).delete();
      await db.quizzes.where("docId").equals(docId).delete();
      await db.attempts.where("docId").equals(docId).delete();
      await db.threads.where("docId").equals(docId).delete();
      await db.notes.where("docId").equals(docId).delete();
      await db.maps.delete(docId);
      await db.sheets.delete(docId);
      await db.breakdowns.delete(docId);
    },
  );
}

/* ------------------------------------------------------------------ */
/* Backup                                                              */
/* ------------------------------------------------------------------ */

const TABLES = [
  "courses", "docs", "pages", "cards", "reviews", "quizzes", "attempts", "threads",
  "notes", "exams", "sessions", "maps", "sheets", "breakdowns", "kv", "texts", "lessons", "roadmaps",
] as const;

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

export async function exportBackup(): Promise<Blob> {
  const out: Record<string, unknown> = { app: "folio", version: 1, exportedAt: Date.now() };
  for (const t of TABLES) out[t] = await db.table(t).toArray();
  const files = await db.files.toArray();
  out.files = await Promise.all(files.map(async (f) => ({ docId: f.docId, data: await blobToDataUrl(f.blob) })));
  return new Blob([JSON.stringify(out)], { type: "application/json" });
}

export async function importBackup(file: File): Promise<number> {
  const data = JSON.parse(await file.text()) as Record<string, unknown>;
  if (data.app !== "folio") throw new Error("This file is not a Folio backup.");
  let count = 0;
  // Decode files first: awaiting anything but Dexie inside a transaction closes it.
  const files: FileRecord[] = [];
  if (Array.isArray(data.files)) {
    for (const f of data.files as { docId: string; data: string }[]) {
      files.push({ docId: f.docId, blob: await (await fetch(f.data)).blob() });
    }
  }
  await db.transaction("rw", [...TABLES.map((t) => db.table(t)), db.files], async () => {
    for (const t of TABLES) {
      const rows = data[t];
      if (Array.isArray(rows)) {
        await db.table(t).bulkPut(rows);
        count += rows.length;
      }
    }
    if (files.length) await db.files.bulkPut(files);
  });
  return count;
}

export async function wipeEverything(): Promise<void> {
  await Promise.all([...TABLES.map((t) => db.table(t).clear()), db.files.clear()]);
}
