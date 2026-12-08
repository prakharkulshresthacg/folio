/**
 * One door to both engines. Claude runs when a key is set; on any failure the
 * offline engine answers instead and the result carries a note saying why.
 */
import { db, docPages, type CheatSheet, type DocRecord, type MapNode } from "../db";
import { arrayBufferToBase64 } from "../pdf";
import { claudeOn } from "../settings";
import * as claude from "./claude";
import { AIError, toAIError } from "./claude";
import * as off from "./offline";
import type {
  AskInput,
  AskResult,
  BreakdownResult,
  CardOptions,
  EngineDoc,
  EngineResult,
  GenCard,
  GenQuestion,
  Graded,
  PageRange,
  PodcastLine,
  QuizOptions,
  StreamHandlers,
  TeachBack,
} from "./types";

export { AIError, toAIError };
export type * from "./types";

const docCache = new Map<string, { at: number; doc: EngineDoc }>();

/** Load a document's pages as the engines see them. */
export async function loadEngineDoc(record: DocRecord): Promise<EngineDoc> {
  const hit = docCache.get(record.id);
  if (hit && hit.at === record.pageCount * 1e9 + record.wordCount && hit.doc.visualMode === record.visualMode) return hit.doc;
  const pages = await docPages(record.id);
  const doc: EngineDoc = {
    id: record.id,
    title: record.title,
    catalog: record.catalog,
    pageCount: record.pageCount,
    pages: pages.map((p) => ({ n: p.n, text: p.text, headings: p.headings })),
    outline: record.outline,
    kind: record.kind,
    visualMode: record.visualMode,
    getPdfBase64: async () => {
      const f = await db.files.get(record.id);
      return f ? arrayBufferToBase64(await f.blob.arrayBuffer()) : null;
    },
  };
  docCache.set(record.id, { at: record.pageCount * 1e9 + record.wordCount, doc });
  if (docCache.size > 6) docCache.delete(docCache.keys().next().value as string);
  return doc;
}

export function forgetEngineDoc(docId: string): void {
  docCache.delete(docId);
}

async function route<T>(
  viaClaude: () => Promise<{ value: T; note?: string } | T>,
  offline: () => T,
  wrapped = true,
): Promise<EngineResult<T>> {
  if (!claudeOn()) return { value: offline(), engine: "offline" };
  try {
    const r = await viaClaude();
    if (wrapped) {
      const w = r as { value: T; note?: string };
      return { value: w.value, engine: "claude", note: w.note };
    }
    return { value: r as T, engine: "claude" };
  } catch (err) {
    const e = toAIError(err);
    if (e.kind === "aborted") throw e;
    return { value: offline(), engine: "offline", note: `${e.message} Showing the offline result instead.` };
  }
}

export const breakdown = (doc: EngineDoc, range: PageRange, h?: StreamHandlers): Promise<EngineResult<BreakdownResult>> =>
  route(() => claude.breakdown(doc, range, h), () => off.breakdown(doc, range));

export const makeCards = (doc: EngineDoc, opts: CardOptions, h?: StreamHandlers): Promise<EngineResult<GenCard[]>> =>
  route(() => claude.makeCards(doc, opts, h), () => off.makeCards(doc, opts));

export const makeQuiz = (doc: EngineDoc, opts: QuizOptions, h?: StreamHandlers): Promise<EngineResult<GenQuestion[]>> =>
  route(() => claude.makeQuiz(doc, opts, h), () => off.makeQuiz(doc, opts));

export const makeNotes = (doc: EngineDoc, range: PageRange, style: "cornell" | "outline", h: StreamHandlers): Promise<EngineResult<string>> =>
  route(() => claude.makeNotes(doc, range, style, h), () => off.makeNotes(doc, range, style));

export const makeMap = (doc: EngineDoc, h?: StreamHandlers): Promise<EngineResult<MapNode>> =>
  route(() => claude.makeMap(doc, h), () => off.makeMap(doc));

export const makeSheet = (doc: EngineDoc, h?: StreamHandlers): Promise<EngineResult<CheatSheet>> =>
  route(() => claude.makeSheet(doc, h), () => off.makeSheet(doc));

export const podcast = (doc: EngineDoc, range: PageRange, h?: StreamHandlers): Promise<EngineResult<PodcastLine[]>> =>
  route(() => claude.podcast(doc, range, h), () => off.podcast(doc, range));

export const teachBack = (doc: EngineDoc, topic: string, explanation: string, h?: StreamHandlers): Promise<EngineResult<TeachBack>> =>
  route(() => claude.teachBack(doc, topic, explanation, h), () => off.teachBack(doc, topic, explanation), false);

export const explainSelection = (doc: EngineDoc, selection: string, page: number | undefined, h: StreamHandlers): Promise<EngineResult<string>> =>
  route(() => claude.explainSelection(doc, selection, page, h), () => off.explainSelection(doc, selection), false);

export const ask = (input: AskInput, h: StreamHandlers): Promise<EngineResult<AskResult>> =>
  route(
    async () => {
      const r = await claude.ask(input, h);
      return { value: { text: r.text, citations: r.citations }, note: r.note };
    },
    () => off.ask(input),
  );

/**
 * Multiple choice, true/false and fill-in are graded locally (instant and exact).
 * Written answers go to Claude when available.
 */
export async function grade(
  q: { type: string; prompt: string; answer: string; options?: string[]; topic?: string },
  given: string,
  h?: StreamHandlers,
): Promise<EngineResult<Graded>> {
  const local = off.grade(q, given);
  if (q.type !== "short" && !(q.type === "fill" && !local.correct && given.trim())) return { value: local, engine: "offline" };
  if (!given.trim()) return { value: local, engine: "offline" };
  return route(() => claude.grade(q, given, h), () => local, false);
}

export const searchDocs = off.searchDocs;
export const testKey = claude.testKey;
