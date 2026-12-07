import type { Breakdown, Citation, MapNode, OutlineItem, Question, TutorMode } from "../db";

export interface EnginePage {
  n: number;
  text: string;
  headings: string[];
}

export interface EngineDoc {
  id: string;
  title: string;
  catalog: number;
  pageCount: number;
  pages: EnginePage[];
  outline: OutlineItem[];
  kind: "pdf" | "text";
  visualMode?: boolean;
  /** Raw PDF bytes, only needed for Claude's visual mode. */
  getPdfBase64?: () => Promise<string | null>;
}

export interface PageRange {
  from: number;
  to: number;
}

export interface GenCard {
  kind: "basic" | "cloze";
  front: string;
  back: string;
  page?: number;
}

export type GenQuestion = Omit<Question, "id">;

export interface CardOptions {
  range: PageRange;
  count: number;
  focus?: string;
}

export interface QuizOptions {
  range: PageRange;
  count: number;
  types: Question["type"][];
  difficulty: "mixed" | "easy" | "hard";
  focus?: string;
}

export interface Graded {
  score: number;
  correct: boolean;
  feedback: string;
}

export interface TeachBack {
  score: number;
  covered: string[];
  missing: string[];
  feedback: string;
}

export interface PodcastLine {
  speaker: "A" | "B";
  text: string;
}

export interface AskInput {
  question: string;
  history: { role: "user" | "assistant"; text: string }[];
  mode: TutorMode;
  docs: EngineDoc[];
  images?: { mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string }[];
}

export interface AskResult {
  text: string;
  citations: Citation[];
}

export interface StreamHandlers {
  onText?: (full: string) => void;
  onStatus?: (status: string) => void;
  signal?: AbortSignal;
}

export type BreakdownResult = Omit<Breakdown, "docId" | "createdAt" | "engine">;

export interface MapResult {
  root: MapNode;
}

export interface EngineResult<T> {
  value: T;
  engine: "offline" | "claude";
  /** Set when only part of the requested range fit the model budget. */
  note?: string;
}
