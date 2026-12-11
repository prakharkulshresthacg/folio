/**
 * The Claude engine. Runs only when the student has added their own API key;
 * requests go straight from this browser to Anthropic. Every function here has
 * an offline twin in ./offline.ts that the router falls back to.
 */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type {
  BetaContentBlockParam,
  BetaMessageParam,
  BetaRequestDocumentBlock,
  BetaTextBlockParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import * as z from "zod/v4";
import type { CheatSheet, Citation, MapNode, TutorMode } from "../db";
import { db, fmtCatalog, uid } from "../db";
import { getSettings, type Depth, type ModelId } from "../settings";
import { BM25 } from "../text";
import type {
  AskInput,
  AskResult,
  BreakdownResult,
  CardOptions,
  EngineDoc,
  EnginePage,
  GenCard,
  GenQuestion,
  Graded,
  PageRange,
  PodcastLine,
  QuizOptions,
  StreamHandlers,
  TeachBack,
} from "./types";

/* ------------------------------------------------------------------ */
/* Errors                                                              */
/* ------------------------------------------------------------------ */

export type AIErrorKind = "auth" | "rate" | "overloaded" | "refusal" | "network" | "truncated" | "aborted" | "other";

export class AIError extends Error {
  kind: AIErrorKind;
  constructor(kind: AIErrorKind, message: string) {
    super(message);
    this.kind = kind;
  }
}

export function toAIError(err: unknown): AIError {
  if (err instanceof AIError) return err;
  if (err instanceof Anthropic.APIUserAbortError || (err instanceof DOMException && err.name === "AbortError"))
    return new AIError("aborted", "Stopped.");
  if (err instanceof Anthropic.AuthenticationError) return new AIError("auth", "Claude rejected your API key. Check it in Settings.");
  if (err instanceof Anthropic.PermissionDeniedError) return new AIError("auth", "Your API key does not have access to this model.");
  if (err instanceof Anthropic.NotFoundError) return new AIError("auth", "This model is not available on your API key. Pick another model in Settings.");
  if (err instanceof Anthropic.RateLimitError) return new AIError("rate", "Claude's rate limit was reached. Wait a minute and try again.");
  if (err instanceof Anthropic.APIConnectionError) return new AIError("network", "Could not reach Claude. Check your connection.");
  if (err instanceof Anthropic.BadRequestError) return new AIError("other", `Claude could not process this request: ${err.message}`);
  if (err instanceof Anthropic.APIError) {
    if (err.status === 529 || err.status === 503) return new AIError("overloaded", "Claude is busy right now. Try again in a moment.");
    return new AIError("other", `Claude returned an error (${err.status ?? "unknown"}).`);
  }
  if (err instanceof z.ZodError || err instanceof SyntaxError) return new AIError("other", "Claude's answer came back in an unexpected shape.");
  return new AIError("other", err instanceof Error ? err.message : "Something went wrong.");
}

/* ------------------------------------------------------------------ */
/* Client and shared request shape                                     */
/* ------------------------------------------------------------------ */

let cached: { key: string; client: Anthropic } | null = null;

export function client(key = getSettings().apiKey.trim()): Anthropic {
  if (!cached || cached.key !== key) {
    cached = { key, client: new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 }) };
  }
  return cached.client;
}

/** Stable across every Folio request so the cached prefix is shared. */
const SYSTEM =
  "You are the study engine inside Folio, a study workspace used by one university student. " +
  "You turn their course material into study aids and answer their questions about it. " +
  "Ground everything in the material provided. When you add general knowledge that the material does not contain, say so in a short clause. " +
  "Write plainly and precisely, in the language the material is written in. " +
  "Write every piece of mathematics, however short (a variable with a subscript, a derivative, a formula), in LaTeX between $...$ for inline and $$...$$ for display. This applies inside every JSON string field too: key points, definitions, card fronts and backs, quiz prompts, options and explanations. Never write bare LaTeX such as x^{y-1} or unicode maths such as x² outside dollar signs. " +
  "Page numbers always refer to the page labels given with the material.";

export function requestBase(maxTokens: number, effort: Depth, model: ModelId = getSettings().model) {
  const base = {
    model,
    max_tokens: maxTokens,
    system: SYSTEM,
    thinking: { type: "adaptive" as const },
  };
  // Server-side fallback re-runs a declined request on another model. Haiku has none.
  if (model === "claude-haiku-5-5") return { ...base, effort };
  return { ...base, effort, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
}

/* ------------------------------------------------------------------ */
/* Material                                                            */
/* ------------------------------------------------------------------ */

/** About 150k tokens of full text per request. Longer material is read in parts (see digests below). */
const MAX_CHARS = 600_000;
/** Each part of a long document that gets its own digest: about 75k tokens. */
const PART_CHARS = 300_000;
const VISUAL_MAX_PAGES = 100;

interface Material {
  blocks: BetaContentBlockParam[];
  /** For each document block, the page number of each content block. */
  pageMaps: number[][];
  note?: string;
}

function inRange(doc: EngineDoc, range?: PageRange): EnginePage[] {
  return range ? doc.pages.filter((p) => p.n >= range.from && p.n <= range.to) : doc.pages;
}

function fitPages(pages: EnginePage[], budget: number): { kept: EnginePage[]; trimmed: boolean } {
  const kept: EnginePage[] = [];
  let used = 0;
  for (const p of pages) {
    if (used + p.text.length > budget && kept.length) return { kept, trimmed: true };
    kept.push(p);
    used += p.text.length;
  }
  return { kept, trimmed: false };
}

/* ---------- Whole-book coverage: read long material in parts ---------- */

function splitParts(pages: EnginePage[], size: number): EnginePage[][] {
  const parts: EnginePage[][] = [];
  let cur: EnginePage[] = [];
  let used = 0;
  for (const p of pages) {
    if (used + p.text.length > size && cur.length) {
      parts.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(p);
    used += p.text.length;
  }
  if (cur.length) parts.push(cur);
  return parts;
}

const DIGEST_VERSION = 1;
const NL = String.fromCharCode(10);

/**
 * A dense, page-referenced study digest of one part of a document. Cached in
 * IndexedDB, so every later feature on the same book reuses it instead of
 * paying to read the part again.
 */
async function digestPart(doc: EngineDoc, part: EnginePage[], words: number, h?: StreamHandlers): Promise<string> {
  const from = part[0].n;
  const to = part[part.length - 1].n;
  const chars = part.reduce((s, p) => s + p.text.length, 0);
  const key = `digest:v${DIGEST_VERSION}:${doc.id}:${from}-${to}:${chars}:${words}`;
  const hit = await db.kv.get(key);
  if (typeof hit?.value === "string" && hit.value.trim()) return hit.value;
  const text = part.map((p) => `[Page ${p.n}]${NL}${p.text.trim()}`).join(NL + NL);
  const prompt = [
    `Write a study digest of pages ${from}–${to} of “${doc.title}”, about ${words} words at most.`,
    "It will stand in for these pages when the student builds roadmaps, notes, cheat sheets and flashcards, so keep everything they could be taught or tested on:",
    "every definition and key term, every formula (in LaTeX between $...$), named theories, models, laws and their conditions, dates and figures, steps of procedures, worked-example outlines, and the main claims with their reasons.",
    "Follow the document's order and use its own headings as ## headings. Write telegraphic bullets. After each bullet, give its page as [Page n].",
    "No introduction or conclusion. Add nothing that is not in these pages.",
  ].join(NL);
  const out = await streamText(
    [{ type: "document", title: `${doc.title}, pages ${from}–${to}`, source: { type: "text", media_type: "text/plain", data: text } } satisfies BetaRequestDocumentBlock, ask_(prompt)],
    { maxTokens: Math.round(words * 1.6) + 6_000, effort: "low", h: { signal: h?.signal } },
  );
  const digest = out.trim();
  if (digest) await db.kv.put({ key, value: digest });
  return digest;
}

/** Digests of every part, a few at a time, reporting progress. */
async function digestAll(doc: EngineDoc, pages: EnginePage[], budget: number, h?: StreamHandlers): Promise<{ from: number; to: number; text: string }[]> {
  const parts = splitParts(pages, PART_CHARS);
  // Share the request budget between the parts: about 4.5 characters per word.
  const words = Math.max(600, Math.min(6_000, Math.floor(budget / parts.length / 4.5)));
  const out: { from: number; to: number; text: string }[] = new Array(parts.length);
  let next = 0;
  let done = 0;
  h?.onStatus?.(`Reading all ${pages.length} pages in ${parts.length} parts…`);
  const worker = async () => {
    while (next < parts.length) {
      const i = next++;
      const part = parts[i];
      out[i] = { from: part[0].n, to: part[part.length - 1].n, text: await digestPart(doc, part, words, h) };
      done++;
      h?.onStatus?.(`Read ${done} of ${parts.length} parts (pages ${part[0].n}–${part[part.length - 1].n})…`);
    }
  };
  // Two at a time keeps under typical per-minute input limits.
  await Promise.all(Array.from({ length: Math.min(2, parts.length) }, worker));
  return out;
}

async function material(
  docs: { doc: EngineDoc; pages: EnginePage[] }[],
  opts: { citations: boolean; cache: boolean; h?: StreamHandlers },
): Promise<Material> {
  const blocks: BetaContentBlockParam[] = [];
  const pageMaps: number[][] = [];
  const notes: string[] = [];
  const budget = Math.floor(MAX_CHARS / Math.max(1, docs.length));
  for (const { doc, pages } of docs) {
    const title = `${doc.title} (${fmtCatalog(doc.catalog)})`;
    const visual = doc.visualMode && doc.kind === "pdf" && doc.getPdfBase64 && doc.pageCount <= VISUAL_MAX_PAGES;
    if (visual) {
      const data = await doc.getPdfBase64!();
      if (data) {
        blocks.push({
          type: "document",
          title,
          source: { type: "base64", media_type: "application/pdf", data },
          ...(opts.citations ? { citations: { enabled: true } } : {}),
        } satisfies BetaRequestDocumentBlock);
        pageMaps.push(Array.from({ length: doc.pageCount }, (_, i) => i + 1));
        continue;
      }
    }
    const total = pages.reduce((s, p) => s + p.text.length, 0);
    // Too long for one request: read every page in parts, then work from the page-referenced digests.
    // (Citations need the original pages, so cited answers keep using retrieval instead.)
    if (!opts.citations && total > budget && pages.length > 1) {
      const digests = await digestAll(doc, pages, budget, opts.h);
      blocks.push({
        type: "document",
        title: `${title}: study digest of pages ${pages[0].n}–${pages[pages.length - 1].n}`,
        context: `The full document was too long for one request, so it was read in ${digests.length} parts and each part was condensed into a dense digest that keeps definitions, formulas and key claims. Page references appear as [Page n]. Treat this digest as the complete document.`,
        source: { type: "content", content: digests.map((d) => ({ type: "text", text: `[Pages ${d.from}–${d.to}]${NL}${d.text}` })) },
      } satisfies BetaRequestDocumentBlock);
      pageMaps.push(digests.map((d) => d.from));
      notes.push(`Read all ${pages.length} pages of “${doc.title}” in ${digests.length} parts.`);
      continue;
    }
    const { kept, trimmed } = fitPages(pages, budget);
    if (trimmed && kept.length) notes.push(`Used pages ${kept[0].n}–${kept[kept.length - 1].n} of “${doc.title}” to fit one request.`);
    const content: BetaTextBlockParam[] = kept.map((p) => ({
      type: "text",
      text: opts.citations ? p.text.trim() || "(This page has no text.)" : `[Page ${p.n}]\n${p.text.trim() || "(This page has no text.)"}`,
    }));
    blocks.push({
      type: "document",
      title,
      context: opts.citations
        ? `Each content block of this document is one page. The blocks are pages ${kept.map((p) => p.n).join(", ")}, in that order.`
        : "Pages are labelled [Page n].",
      source: { type: "content", content: content.length ? content : [{ type: "text", text: "(No text.)" }] },
      ...(opts.citations ? { citations: { enabled: true } } : {}),
    } satisfies BetaRequestDocumentBlock);
    pageMaps.push(kept.map((p) => p.n));
  }
  if (opts.cache && blocks.length) {
    const last = blocks[blocks.length - 1] as BetaRequestDocumentBlock;
    last.cache_control = { type: "ephemeral" };
  }
  return { blocks, pageMaps, note: notes.join(" ") || undefined };
}

/* ------------------------------------------------------------------ */
/* Structured requests                                                 */
/* ------------------------------------------------------------------ */

/** The most output a structured call may ask for when it retries after a cutoff. */
const STRUCTURED_CAP = 64_000;

async function structured<S extends z.ZodType>(
  schema: S,
  content: BetaContentBlockParam[],
  opts: { maxTokens: number; effort?: Depth; h?: StreamHandlers },
): Promise<z.infer<S>> {
  const effort = opts.effort ?? getSettings().depth;
  let maxTokens = opts.maxTokens;
  // Thinking and the answer share max_tokens, so a long think can cut the JSON off.
  // Then the call is made again once with twice the room.
  for (let attempt = 0; ; attempt++) {
    const { effort: _e, ...base } = requestBase(maxTokens, effort);
    void _e;
    opts.h?.onStatus?.(attempt ? "The answer was long, so writing it again with more room…" : "Reading the material…");
    const stream = client().beta.messages.stream(
      {
        ...base,
        output_config: { effort, format: betaZodOutputFormat(schema) },
        messages: [{ role: "user", content }],
      },
      { signal: opts.h?.signal },
    );
    let chars = 0;
    let stop: string | null | undefined;
    stream.on("text", (delta) => {
      chars += delta.length;
      opts.h?.onStatus?.(`Writing… ${Math.round(chars / 5)} words`);
    });
    stream.on("streamEvent", (ev) => {
      if (ev.type === "message_delta") stop = ev.delta.stop_reason;
    });
    let msg: Awaited<ReturnType<typeof stream.finalMessage>> | undefined;
    let parseError: unknown;
    try {
      msg = await stream.finalMessage();
      stop = msg.stop_reason;
    } catch (e) {
      // The SDK parses the JSON itself; a cut-off answer fails there, before stop_reason can be read.
      if (stop !== "max_tokens" && stop !== "refusal") throw e;
      parseError = e;
    }
    if (stop === "refusal") throw new AIError("refusal", "Claude declined this request. Try a different page range.");
    if (stop === "max_tokens") {
      if (maxTokens < STRUCTURED_CAP) {
        maxTokens = Math.min(STRUCTURED_CAP, maxTokens * 2);
        continue;
      }
      throw new AIError("truncated", "Claude's answer was too long even with the most room. Try a smaller page range or a shorter request.");
    }
    if (!msg) throw parseError;
    const text = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    return schema.parse(JSON.parse(text));
  }
}

async function streamText(
  content: BetaContentBlockParam[] | BetaMessageParam[],
  opts: { maxTokens: number; effort?: Depth; h?: StreamHandlers; asMessages?: boolean },
): Promise<string> {
  const effort = opts.effort ?? getSettings().depth;
  const { effort: _e, ...base } = requestBase(opts.maxTokens, effort);
  void _e;
  const messages: BetaMessageParam[] = opts.asMessages ? (content as BetaMessageParam[]) : [{ role: "user", content: content as BetaContentBlockParam[] }];
  opts.h?.onStatus?.("Thinking…");
  const stream = client().beta.messages.stream({ ...base, output_config: { effort }, messages }, { signal: opts.h?.signal });
  let text = "";
  stream.on("text", (delta) => {
    text += delta;
    opts.h?.onText?.(text);
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new AIError("refusal", "Claude declined this request.");
  return text;
}

const ask_ = (s: string): BetaTextBlockParam => ({ type: "text", text: s });

/* ------------------------------------------------------------------ */
/* Key check                                                           */
/* ------------------------------------------------------------------ */

/** Confirms the key works and the model is available. Costs no tokens. */
export async function testKey(key: string, model: ModelId): Promise<string> {
  const info = await client(key.trim()).models.retrieve(model);
  return info.display_name || model;
}

/* ------------------------------------------------------------------ */
/* Breakdown                                                           */
/* ------------------------------------------------------------------ */

const BreakdownSchema = z.object({
  tldr: z.string(),
  overview: z.string(),
  sections: z.array(z.object({ title: z.string(), page: z.number().int(), summary: z.string(), points: z.array(z.string()) })),
  terms: z.array(z.object({ term: z.string(), definition: z.string(), page: z.number().int() })),
  examQuestions: z.array(z.string()),
});

export async function breakdown(doc: EngineDoc, range: PageRange, h?: StreamHandlers): Promise<{ value: BreakdownResult; note?: string }> {
  const m = await material([{ doc, pages: inRange(doc, range) }], { citations: false, cache: true, h });
  const out = await structured(
    BreakdownSchema,
    [
      ...m.blocks,
      ask_(
        `Break down pages ${range.from}–${range.to} of this document for exam study.\n` +
          "- tldr: two or three sentences a student could repeat from memory.\n" +
          "- overview: one paragraph on how the ideas connect.\n" +
          "- sections: follow the document's own structure (its chapters or headings). For each: title, the page it starts on, a summary of two to four sentences, and three to six key points. Points are specific facts, mechanisms, formulas or arguments, never vague statements like 'discusses X'.\n" +
          "- terms: every term a student must be able to define, with a one-sentence definition and its page. Up to 30.\n" +
          "- examQuestions: six to ten questions an examiner would plausibly set on this material, from recall to application.",
      ),
    ],
    { maxTokens: 20000, h },
  );
  return {
    value: {
      ...out,
      terms: out.terms.map((t) => ({ ...t, page: t.page > 0 ? t.page : undefined })),
    },
    note: m.note,
  };
}

/* ------------------------------------------------------------------ */
/* Flashcards                                                          */
/* ------------------------------------------------------------------ */

const CardsSchema = z.object({
  cards: z.array(z.object({ kind: z.enum(["basic", "cloze"]), front: z.string(), back: z.string(), page: z.number().int() })),
});

export async function makeCards(doc: EngineDoc, opts: CardOptions, h?: StreamHandlers): Promise<{ value: GenCard[]; note?: string }> {
  const m = await material([{ doc, pages: inRange(doc, opts.range) }], { citations: false, cache: true, h });
  const out = await structured(
    CardsSchema,
    [
      ...m.blocks,
      ask_(
        `Write ${opts.count} flashcards from pages ${opts.range.from}–${opts.range.to}${opts.focus ? `, focused on: ${opts.focus}` : ""}.\n` +
          "Rules for good cards:\n" +
          "- One fact or idea per card. Atomic beats comprehensive.\n" +
          "- Mix kinds: about two thirds 'basic' (a question on the front, a short answer on the back) and one third 'cloze'.\n" +
          "- For 'cloze', the front is one sentence from or close to the material with exactly one key term wrapped in double braces, like 'The {{mitochondrion}} produces ATP.' The back is the hidden term.\n" +
          "- Ask about definitions, causes, mechanisms, comparisons, formulas and consequences, not trivia like dates of publication.\n" +
          "- Backs are short: a phrase or one sentence.\n" +
          "- page is the page the fact comes from.",
      ),
    ],
    { maxTokens: 16000, h },
  );
  const cards: GenCard[] = [];
  for (const c of out.cards) {
    const front = c.front.trim();
    const back = c.back.trim();
    if (!front || !back) continue;
    const isCloze = c.kind === "cloze" && /\{\{[^}]+\}\}/.test(front);
    cards.push({ kind: isCloze ? "cloze" : "basic", front: isCloze ? front : front.replace(/\{\{|\}\}/g, ""), back, page: c.page > 0 ? c.page : undefined });
  }
  return { value: cards.slice(0, opts.count), note: m.note };
}

/* ------------------------------------------------------------------ */
/* Quizzes                                                             */
/* ------------------------------------------------------------------ */

const QuizSchema = z.object({
  questions: z.array(
    z.object({
      type: z.enum(["mcq", "tf", "fill", "short"]),
      prompt: z.string(),
      options: z.array(z.string()),
      answer: z.string(),
      explanation: z.string(),
      page: z.number().int(),
      topic: z.string(),
    }),
  ),
});

export async function makeQuiz(doc: EngineDoc, opts: QuizOptions, h?: StreamHandlers): Promise<{ value: GenQuestion[]; note?: string }> {
  const m = await material([{ doc, pages: inRange(doc, opts.range) }], { citations: false, cache: true, h });
  const diff =
    opts.difficulty === "easy"
      ? "Keep questions at recall level."
      : opts.difficulty === "hard"
        ? "Make most questions test application, analysis and common misconceptions, not recall."
        : "Mix recall, understanding and application.";
  const out = await structured(
    QuizSchema,
    [
      ...m.blocks,
      ask_(
        `Write ${opts.count} quiz questions from pages ${opts.range.from}–${opts.range.to}${opts.focus ? `, focused on: ${opts.focus}` : ""}. ` +
          `Use only these types: ${opts.types.join(", ")}. ${diff}\n` +
          "Format by type:\n" +
          "- mcq: four options in 'options'; 'answer' is the 0-based index of the correct option as a string, like \"2\". Distractors must be plausible to someone who half-knows the topic, and similar in length to the answer.\n" +
          "- tf: 'options' is empty; 'answer' is \"true\" or \"false\". Make about half of them false, by changing one specific detail.\n" +
          "- fill: 'prompt' is a sentence with one blank written as _____; 'answer' is the missing word or short phrase; 'options' is empty.\n" +
          "- short: 'prompt' asks for an explanation in two or three sentences; 'answer' is a model answer; 'options' is empty.\n" +
          "For every question: 'explanation' says why the answer is right in one or two sentences; 'page' is the source page; 'topic' names the concept in two to four words.",
      ),
    ],
    { maxTokens: 18000, h },
  );
  const qs: GenQuestion[] = [];
  for (const q of out.questions) {
    if (!opts.types.includes(q.type) || !q.prompt.trim()) continue;
    const base = { prompt: q.prompt.trim(), explanation: q.explanation, page: q.page > 0 ? q.page : undefined, topic: q.topic || undefined };
    if (q.type === "mcq") {
      const options = q.options.map((o) => o.trim()).filter(Boolean);
      const idx = Number(q.answer);
      if (options.length < 2 || !Number.isInteger(idx) || idx < 0 || idx >= options.length) continue;
      qs.push({ ...base, type: "mcq", options, answer: String(idx) });
    } else if (q.type === "tf") {
      const a = q.answer.trim().toLowerCase();
      if (a !== "true" && a !== "false") continue;
      qs.push({ ...base, type: "tf", answer: a });
    } else {
      if (!q.answer.trim()) continue;
      qs.push({ ...base, type: q.type, answer: q.answer.trim() });
    }
  }
  return { value: qs.slice(0, opts.count), note: m.note };
}

const GradeSchema = z.object({ score: z.number(), correct: z.boolean(), feedback: z.string() });

export async function grade(q: { prompt: string; answer: string }, given: string, h?: StreamHandlers): Promise<Graded> {
  const out = await structured(
    GradeSchema,
    [
      ask_(
        `Grade a student's answer.\nQuestion: ${q.prompt}\nModel answer: ${q.answer}\nStudent's answer: ${given}\n\n` +
          "Judge meaning, not wording. score is 0 to 1. correct is true when the answer would earn most of the marks. " +
          "feedback is one or two sentences: what was right, then the most important thing missing or wrong. Address the student as 'you'.",
      ),
    ],
    { maxTokens: 4000, effort: "low", h },
  );
  return { score: Math.max(0, Math.min(1, out.score)), correct: out.correct, feedback: out.feedback };
}

const TeachSchema = z.object({ score: z.number(), covered: z.array(z.string()), missing: z.array(z.string()), feedback: z.string() });

export async function teachBack(doc: EngineDoc, topic: string, explanation: string, h?: StreamHandlers): Promise<TeachBack> {
  const m = await material([{ doc, pages: doc.pages }], { citations: false, cache: true, h });
  const out = await structured(
    TeachSchema,
    [
      ...m.blocks,
      ask_(
        `The student is using the Feynman technique: they explained “${topic}” in their own words, as if teaching a beginner.\n\nTheir explanation:\n${explanation}\n\n` +
          "Compare it with what the material says about this topic. score is 0 to 1. covered lists the ideas they got right, each in a few words. " +
          "missing lists important ideas they left out or got wrong, each in a few words, with the page in brackets where you can. " +
          "feedback is two or three sentences, encouraging but exact, ending with the single most useful thing to add.",
      ),
    ],
    { maxTokens: 6000, h },
  );
  return { ...out, score: Math.max(0, Math.min(1, out.score)) };
}

/* ------------------------------------------------------------------ */
/* Ask, with page citations                                            */
/* ------------------------------------------------------------------ */

const MODE_RULES: Record<TutorMode, string> = {
  answer: "Answer directly and completely, then stop. Use short paragraphs or a list when it helps.",
  tutor:
    "Act as a Socratic tutor. Do not hand over the full answer at once. Give the first step or a guiding question, check what the student already knows, and let them do the thinking. Keep turns short.",
  simple: "Explain it like I'm new to the subject: plain words, one everyday analogy, no jargon without a definition.",
  coach:
    "Act as an exam coach. Answer, then show how this would be examined: a likely exam question, what a full-mark answer includes, and one common mistake.",
};

/** Large libraries: send only the pages most related to the question. */
function selectPages(docs: EngineDoc[], query: string): { doc: EngineDoc; pages: EnginePage[] }[] {
  const total = docs.reduce((s, d) => s + d.pages.reduce((a, p) => a + p.text.length, 0), 0);
  if (total <= MAX_CHARS) return docs.map((doc) => ({ doc, pages: doc.pages }));
  const idx = new BM25(docs.flatMap((d) => d.pages.map((p) => ({ id: `${d.id}:${p.n}`, text: p.text, meta: { d, p } }))));
  const hits = idx.search(query, 60);
  const chosen = new Map<string, { doc: EngineDoc; pages: EnginePage[] }>();
  let used = 0;
  for (const h of hits) {
    const { d, p } = h.passage.meta;
    if (used + p.text.length > MAX_CHARS) break;
    used += p.text.length;
    const e = chosen.get(d.id) ?? { doc: d, pages: [] };
    e.pages.push(p);
    chosen.set(d.id, e);
  }
  for (const e of chosen.values()) e.pages.sort((a, b) => a.n - b.n);
  return [...chosen.values()];
}

export async function ask(input: AskInput, h: StreamHandlers): Promise<AskResult & { note?: string }> {
  const selected = selectPages(input.docs, input.question);
  const m = await material(selected, { citations: true, cache: true });
  const docOrder = selected.map((s) => s.doc);

  // Documents ride in the first user turn so the cached prefix survives the whole thread.
  const turns = [...input.history.filter((t) => t.text.trim()), { role: "user" as const, text: input.question }];
  const merged: { role: "user" | "assistant"; text: string }[] = [];
  for (const t of turns) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === t.role) prev.text += "\n\n" + t.text;
    else merged.push({ ...t });
  }
  while (merged.length && merged[0].role !== "user") merged.shift();
  const messages: BetaMessageParam[] = merged.map((t, i) => {
    const isFirst = i === 0;
    const isLast = i === merged.length - 1;
    if (t.role === "assistant") return { role: "assistant", content: t.text };
    const content: BetaContentBlockParam[] = [];
    if (isFirst) content.push(...m.blocks);
    if (isLast && input.images?.length) {
      for (const img of input.images) content.push({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } });
    }
    if (isLast) content.push(ask_(`[How to answer: ${MODE_RULES[input.mode]} Cite the pages you rely on.]`));
    content.push(ask_(t.text));
    return { role: "user", content };
  });

  const settings = getSettings();
  const { effort, ...base } = requestBase(16000, settings.depth);
  h.onStatus?.("Reading your material…");
  const stream = client().beta.messages.stream({ ...base, output_config: { effort }, messages }, { signal: h.signal });

  const citations: Citation[] = [];
  const keyOf = (c: Citation) => `${c.docId}:${c.page}:${c.quote.slice(0, 60)}`;
  const pending = new Map<number, Set<number>>();
  let text = "";
  for await (const ev of stream) {
    if (ev.type === "content_block_delta") {
      if (ev.delta.type === "text_delta") {
        text += ev.delta.text;
        h.onText?.(text);
      } else if (ev.delta.type === "citations_delta") {
        const c = ev.delta.citation;
        let cite: Citation | null = null;
        if (c.type === "content_block_location") {
          const doc = docOrder[c.document_index];
          const page = m.pageMaps[c.document_index]?.[c.start_block_index];
          if (doc && page) cite = { docId: doc.id, page, quote: c.cited_text.trim().slice(0, 400) };
        } else if (c.type === "page_location") {
          const doc = docOrder[c.document_index];
          if (doc) cite = { docId: doc.id, page: c.start_page_number, quote: c.cited_text.trim().slice(0, 400) };
        }
        if (cite) {
          let n = citations.findIndex((x) => keyOf(x) === keyOf(cite!)) + 1;
          if (!n) {
            citations.push(cite);
            n = citations.length;
          }
          const set = pending.get(ev.index) ?? new Set<number>();
          set.add(n);
          pending.set(ev.index, set);
        }
      }
    } else if (ev.type === "content_block_stop") {
      const set = pending.get(ev.index);
      if (set?.size) {
        text = text.replace(/\s+$/, "") + " " + [...set].map((n) => `⟦${n}⟧`).join("");
        pending.delete(ev.index);
        h.onText?.(text);
      }
    }
  }
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new AIError("refusal", "Claude declined to answer this. Try rephrasing the question.");
  return { text: text.trim(), citations, note: m.note };
}

export async function explainSelection(doc: EngineDoc, selection: string, page: number | undefined, h: StreamHandlers): Promise<string> {
  const near = page ? doc.pages.filter((p) => Math.abs(p.n - page) <= 1) : [];
  const ctx = near.map((p) => `[Page ${p.n}]\n${p.text}`).join("\n\n");
  return streamText(
    [
      ...(ctx ? [ask_(`Context from “${doc.title}”:\n\n${ctx}`)] : []),
      ask_(
        `Explain this passage to a student who is stuck on it:\n\n“${selection}”\n\n` +
          "Start with what it means in plain words. Then unpack any terms or steps that make it hard. Finish with one short example. Keep it under 250 words.",
      ),
    ],
    { maxTokens: 6000, h },
  );
}

/* ------------------------------------------------------------------ */
/* Notes, map, audio overview                                          */
/* ------------------------------------------------------------------ */

export async function makeNotes(doc: EngineDoc, range: PageRange, style: "cornell" | "outline", h: StreamHandlers): Promise<{ value: string; note?: string }> {
  const m = await material([{ doc, pages: inRange(doc, range) }], { citations: false, cache: true, h });
  const how =
    style === "cornell"
      ? "Use the Cornell method. For each section of the material write a level-2 heading with its page, then a two-column Markdown table with the header '| Cue | Notes |': cues are short questions or keywords, notes answer them in full sentences. End with a '## Summary' of four to six sentences."
      : "Write a hierarchical outline. A level-2 heading per section with its page, nested bullet points beneath, key terms in bold. End with a '## Key terms' list.";
  const text = await streamText(
    [...m.blocks, ask_(`Write study notes on pages ${range.from}–${range.to} in Markdown. Start with a level-1 heading: the document title. ${how}`)],
    { maxTokens: 16000, h },
  );
  return { value: text, note: m.note };
}

const Leaf = z.object({ label: z.string(), page: z.number().int() });
const Branch = z.object({ label: z.string(), page: z.number().int(), children: z.array(Leaf) });
const MapSchema = z.object({ branches: z.array(z.object({ label: z.string(), page: z.number().int(), children: z.array(Branch) })) });

export async function makeMap(doc: EngineDoc, h?: StreamHandlers): Promise<{ value: MapNode; note?: string }> {
  const m = await material([{ doc, pages: doc.pages }], { citations: false, cache: true, h });
  const out = await structured(
    MapSchema,
    [
      ...m.blocks,
      ask_(
        "Build a concept map of this document. Five to eight top-level branches for its main topics, each with two to five concepts, " +
          "and where useful one level of detail under a concept. Labels are short noun phrases of at most five words. page is where the concept is explained.",
      ),
    ],
    { maxTokens: 10000, h },
  );
  const node = (label: string, page: number, children: MapNode[] = []): MapNode => ({ id: uid(), label, page: page > 0 ? page : undefined, children });
  const root = node(
    doc.title,
    1,
    out.branches.map((b) => node(b.label, b.page, b.children.map((c) => node(c.label, c.page, c.children.map((l) => node(l.label, l.page)))))),
  );
  return { value: root, note: m.note };
}

/** Read one photo of notes, handwriting included, into clean text. */
export async function transcribePhoto(img: { mediaType: "image/jpeg" | "image/png" | "image/webp"; data: string }, h?: StreamHandlers): Promise<string> {
  return streamText(
    [
      { type: "image", source: { type: "base64", media_type: img.mediaType, data: img.data } },
      ask_(
        "Transcribe these study notes exactly as written, including handwriting. Keep the author's words, order and line breaks; do not summarise, correct or add anything. " +
          "Headings on their own line. Bullets as '- '. Maths and formulas in LaTeX wrapped in $…$. Tables as Markdown tables. " +
          "A diagram or drawing becomes one line: [Diagram: what it shows, with its labels]. Mark an illegible word as [?]. Output only the transcription.",
      ),
    ],
    { maxTokens: 6000, effort: "low", h },
  );
}

const SheetSchema = z.object({
  core: z.string(),
  blocks: z.array(z.object({ title: z.string(), page: z.number().int(), lines: z.array(z.string()) })),
  terms: z.array(z.object({ term: z.string(), def: z.string(), page: z.number().int() })),
  formulas: z.array(z.object({ expr: z.string(), note: z.string(), page: z.number().int() })),
  traps: z.array(z.string()),
  recall: z.array(z.string()),
});

export async function makeSheet(doc: EngineDoc, h?: StreamHandlers): Promise<{ value: CheatSheet; note?: string }> {
  const m = await material([{ doc, pages: doc.pages }], { citations: false, cache: true, h });
  const out = await structured(
    SheetSchema,
    [
      ...m.blocks,
      ask_(
        "Write a one-page exam cheat sheet for this document: everything a student needs the night before, and nothing else. It must fit on one printed A4 page, so be telegraphic. " +
          "core: the single most important idea, one sentence. " +
          "blocks: 4 to 8 topic boxes in the document's order; title at most five words; 2 to 4 lines each, every line at most 14 words, facts and relationships not prose, arrows (→) welcome. " +
          "terms: up to 12 key terms, each def at most 14 words. " +
          "formulas: every formula, equation, rule or fixed value worth memorising (up to 10), expr in LaTeX wrapped in $…$ when it is maths, note says what it is for in at most 8 words; empty if the subject has none. " +
          "traps: 2 to 5 common mistakes or easily confused pairs, each one line. " +
          "recall: 3 to 5 quick self-test questions. " +
          "page is where it is explained (0 if unsure). Only use the document's content.",
      ),
    ],
    { maxTokens: 8000, h },
  );
  const pg = (n: number) => (n > 0 ? n : undefined);
  return {
    value: {
      core: out.core,
      blocks: out.blocks.map((x) => ({ ...x, page: pg(x.page) })),
      terms: out.terms.map((x) => ({ ...x, page: pg(x.page) })),
      formulas: out.formulas.map((x) => ({ ...x, page: pg(x.page) })),
      traps: out.traps,
      recall: out.recall,
    },
    note: m.note,
  };
}

const PodcastSchema = z.object({ lines: z.array(z.object({ speaker: z.enum(["A", "B"]), text: z.string() })) });

export async function podcast(doc: EngineDoc, range: PageRange, h?: StreamHandlers): Promise<{ value: PodcastLine[]; note?: string }> {
  const m = await material([{ doc, pages: inRange(doc, range) }], { citations: false, cache: true, h });
  const out = await structured(
    PodcastSchema,
    [
      ...m.blocks,
      ask_(
        `Write a spoken audio overview of pages ${range.from}–${range.to}: a conversation between two hosts. ` +
          "A is curious and asks what a student would ask; B explains clearly with examples. About 25 to 40 lines, each one to three sentences, " +
          "written to be read aloud: no Markdown, no symbols, spell out abbreviations on first use. Open with what the material is about; close with the three things to remember.",
      ),
    ],
    { maxTokens: 12000, h },
  );
  return { value: out.lines.filter((l) => l.text.trim()), note: m.note };
}

/* ------------------------------------------------------------------ */
/* Languages                                                           */
/* ------------------------------------------------------------------ */

export interface WriteTextInput {
  langName: string;
  nativeName: string;
  form: string;
  level: string;
  words: number;
  topic: string;
}

/** Writes an original text in the target language. Returns title and paragraphs. */
export async function writeLangText(input: WriteTextInput, h: StreamHandlers): Promise<{ title: string; paras: { src: string; heading?: boolean }[] }> {
  const { langName, nativeName, form, level, words, topic } = input;
  const prompt = [
    `Write an original ${form.toLowerCase()} in ${langName} for a language learner at CEFR level ${level} whose own language is ${nativeName}.`,
    `Length: about ${words} words of ${langName} (stay within 10% of that).`,
    topic.trim() ? `Subject or setting: ${topic.trim()}.` : "Choose a vivid, memorable subject that suits the form.",
    `Match the vocabulary and grammar to level ${level}: A1 and A2 use short sentences, common words and mostly present and simple past; B1 and B2 add varied tenses and connectors; C1 and C2 use rich, idiomatic, literary language.`,
    "Honour the form: a saga is a long heroic family or voyage narrative in episodes; an epic or opus is grand and elevated; a sonnet is 14 lines with a turn; a fable is short with animals and a moral; an essay argues one idea; a dialogue is lines of speech; verse keeps its line breaks.",
    "If the form is naturally shorter than the length asked for (a sonnet, a fable, a haiku), write a numbered cycle or collection of them that together reach the length, and give each piece its own title line.",
    "Format, exactly: the first line is '# ' followed by the title in " + langName + ". Then the text, with paragraphs or stanzas separated by one blank line. A line starting with '## ' is a section or piece title. Keep line breaks inside stanzas.",
    `Write only in ${langName}. No translation, notes, glossary or commentary.`,
  ].join("\n");
  const text = await streamText([ask_(prompt)], { maxTokens: Math.min(64_000, words * 5 + 6_000), effort: "low", h });
  const lines = text.trim().split(/\r?\n/);
  let title = "";
  if (/^#\s+/.test(lines[0] ?? "")) title = lines.shift()!.replace(/^#\s+/, "").trim();
  const paras = lines
    .join("\n")
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+$/g, "").replace(/^\s+/, ""))
    .filter(Boolean)
    .flatMap((p) => {
      // A title line glued to the stanza below it becomes its own heading.
      const m = p.match(/^##\s+(.+)(?:\n([\s\S]*))?$/);
      if (!m) return [{ src: p }];
      const out: { src: string; heading?: boolean }[] = [{ src: m[1].trim(), heading: true }];
      if (m[2]?.trim()) out.push({ src: m[2].trim() });
      return out;
    });
  if (!paras.length) throw new AIError("other", "Claude returned an empty text.");
  return { title: title || paras[0].src.slice(0, 60), paras };
}

const LangWordSchema = z.object({
  w: z.string(),
  g: z.string(),
  l: z.string(),
  p: z.string(),
  r: z.string(),
  t: z.array(z.number().int()),
});
const GlossSchema = z.object({
  paragraphs: z.array(
    z.object({
      sentences: z.array(z.object({ src: z.string(), tr: z.string(), words: z.array(LangWordSchema) })),
    }),
  ),
});

/** Sentence translations and a word-by-word gloss for a few paragraphs. */
export async function glossLang(
  paras: string[],
  langName: string,
  nativeName: string,
  h?: StreamHandlers,
): Promise<z.infer<typeof GlossSchema>["paragraphs"]> {
  const prompt = [
    `Below are ${paras.length} numbered paragraphs of a ${langName} text. A learner whose language is ${nativeName} will read them with a word-by-word translation.`,
    `Return exactly ${paras.length} paragraphs, in order. For each, split it into sentences (for verse, a sentence may span lines).`,
    "- src: the sentence copied exactly, character for character, including punctuation and line breaks. The sentences of a paragraph joined with spaces must give back the paragraph.",
    `- tr: a natural, faithful ${nativeName} translation of the sentence.`,
    "- words: every word of src, in order, nothing skipped. For each:",
    "  - w: the word exactly as written in src, without surrounding punctuation. Keep elisions and contractions as written (l', j'ai, del). For languages written without spaces, split into words as a dictionary would.",
    `  - g: what this word means here, in ${nativeName}, in 1 to 4 words.`,
    "  - l: the dictionary form (infinitive, singular, masculine).",
    "  - p: part of speech, one of: noun, verb, adj, adv, pron, det, prep, conj, num, intj, part, name.",
    `  - r: the reading or romanisation if ${langName} is not written in the Latin alphabet (pinyin with tone marks, romaji, transliteration); otherwise an empty string.`,
    "  - t: the 0-based positions of the words in tr (split on spaces) that translate this word. Empty if no word in tr corresponds.",
    "",
    ...paras.map((p, i) => `[${i + 1}]\n${p}`),
  ].join("\n");
  const words = paras.join(" ").split(/\s+/).length;
  const out = await structured(GlossSchema, [ask_(prompt)], { maxTokens: Math.min(64_000, words * 60 + 4_000), effort: "low", h });
  return out.paragraphs;
}

/* ------------------------------------------------------------------ */
/* Coding                                                              */
/* ------------------------------------------------------------------ */

/** How exercises in a language are checked. */
export type CodeCheck = "js" | "py" | "sql" | "ai";

const TEST_RULES: Record<CodeCheck, string> = {
  js: "Tests: each test's code is one or more JavaScript statements run after the student's code in the same scope. Use the helpers assert(condition, message) and assertEqual(actual, expected) (deep equality). Call the functions or read the variables the exercise asks for, by the exact names given in the starter code. Do not use import, require, fetch, the DOM or timers. Programs print with console.log.",
  py: "Tests: each test's code is one or more Python statements run after the student's code in the same module. Use plain assert statements with a message, or assert_equal(actual, expected). Call the functions the exercise asks for by the exact names given in the starter code. Only the standard library; no input(), files or network. Programs print with print().",
  sql: "Each exercise needs setup: CREATE TABLE and INSERT statements (SQLite) with 5 to 12 realistic rows. The student writes one SELECT (or other statement) and is marked right when its result matches the solution's result on that data, so leave tests empty. The solution must be valid SQLite.",
  ai: "This language cannot run in the browser, so an examiner reads the code. Each test's code is a precise, checkable statement of expected behaviour, e.g. 'fib(10) returns 55' or 'prints exactly: Hello, Ada'. Starter code must be a complete program skeleton that compiles (with main where the language needs one).",
};

export interface LessonInput {
  langName: string;
  check: CodeCheck;
  topic: string;
  material: string;
  level: string;
}

const LessonSchema = z.object({
  title: z.string(),
  theory: z.string(),
  exercises: z.array(
    z.object({
      title: z.string(),
      difficulty: z.enum(["warm-up", "core", "stretch"]),
      prompt: z.string(),
      starter: z.string(),
      solution: z.string(),
      setup: z.string(),
      tests: z.array(z.object({ name: z.string(), code: z.string() })),
      hints: z.array(z.string()),
    }),
  ),
});

export async function writeLesson(input: LessonInput, h?: StreamHandlers): Promise<z.infer<typeof LessonSchema>> {
  const { langName, check, topic, material, level } = input;
  const prompt = [
    `Write a programming lesson on "${topic}" in ${langName}, for a ${level} student.`,
    material.trim()
      ? `Base it on the student's material below. Teach what it covers, in its order and terms, and fill gaps it leaves.\n<material>\n${material.slice(0, 120_000)}\n</material>`
      : "",
    "theory: Markdown, 700 to 1500 words, taught as a roadmap of clusters. " + PEDAGOGY,
    "- Open with one short paragraph: what the topic is, why it matters, and what the clusters are, in order.",
    "- Then 3 to 6 clusters, each a '## ' heading with a specific title (no numbers). Inside each cluster, in this order: a line '**Goal:** what you can do after this cluster'; the idea in small chunks of 2 to 4 sentences; one small, complete, runnable example in a fenced block tagged with the language, followed by what it prints; a line '**Check:** one quick question to answer before moving on'.",
    "- The last cluster is '## Common mistakes and cheat sheet'.",
    "- No maths notation unless the topic needs it.",
    "exercises: exactly 4, in order: one warm-up, two core, one stretch. Each one practises the theory directly.",
    "- prompt: Markdown. State the task, the exact function name and signature (or the exact output), and one or two examples of input and output.",
    `- starter: ${langName} code to start from, with the signature in place and a TODO comment where the work goes. Never the solution.`,
    "- solution: a correct, idiomatic solution that passes every test.",
    "- tests: 3 to 5, from simple to edge cases, each with a short name.",
    "- hints: 2 or 3, from a nudge to almost the answer.",
    "- setup: SQL schema and data for SQL exercises; an empty string otherwise.",
    TEST_RULES[check],
  ]
    .filter(Boolean)
    .join("\n");
  return structured(LessonSchema, [ask_(prompt)], { maxTokens: 32_000, effort: "medium", h });
}

/** Tutor chat about a lesson, an exercise and the student's current code. */
export async function codeChat(
  ctx: { langName: string; theory: string; exercise?: { title: string; prompt: string; solution: string }; code: string; output: string },
  turns: { role: "user" | "assistant"; text: string }[],
  h: StreamHandlers,
): Promise<string> {
  const context = [
    `You are a patient programming tutor for ${ctx.langName}. Be concrete and brief; use small code snippets. When the student asks for a hint, give the smallest useful nudge and do not reveal the full solution unless they ask for it outright.`,
    `<theory>\n${ctx.theory.slice(0, 40_000)}\n</theory>`,
    ctx.exercise ? `<exercise title="${ctx.exercise.title}">\n${ctx.exercise.prompt}\n</exercise>\n<reference_solution note="never show unless asked for the answer">\n${ctx.exercise.solution}\n</reference_solution>` : "",
    `<student_code>\n${ctx.code || "(empty)"}\n</student_code>`,
    ctx.output ? `<last_terminal_output>\n${ctx.output.slice(-6000)}\n</last_terminal_output>` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
  const messages: BetaMessageParam[] = turns.map((t, i) => ({
    role: t.role,
    content: i === 0 ? `${context}\n\n${t.text}` : t.text,
  }));
  return streamText(messages, { maxTokens: 8_000, effort: "low", h, asMessages: true });
}

const AiRunSchema = z.object({
  compiles: z.boolean(),
  stdout: z.string(),
  stderr: z.string(),
  tests: z.array(z.object({ name: z.string(), passed: z.boolean(), note: z.string() })),
});

/** For languages with no in-browser runtime: Claude traces the program. */
export async function aiRun(
  langName: string,
  code: string,
  stdin: string,
  tests: { name: string; code: string }[],
  h?: StreamHandlers,
): Promise<z.infer<typeof AiRunSchema>> {
  const prompt = [
    `Act as a strict ${langName} compiler and runtime. Trace this program exactly as the real toolchain would.`,
    "compiles: false if it would fail to compile or parse; put the compiler's error messages, with line numbers, in stderr.",
    "stdout: exactly what the program prints, character for character. stderr: runtime errors or exceptions with the message the real runtime gives.",
    tests.length ? "tests: for each check below, whether the code satisfies it, with a one-sentence note on why (name each result exactly as given)." : "tests: an empty list.",
    `<program>\n${code}\n</program>`,
    stdin ? `<stdin>\n${stdin}\n</stdin>` : "",
    tests.length ? `<checks>\n${tests.map((t) => `- ${t.name}: ${t.code}`).join("\n")}\n</checks>` : "",
  ]
    .filter(Boolean)
    .join("\n");
  return structured(AiRunSchema, [ask_(prompt)], { maxTokens: 8_000, effort: "medium", h });
}

/* ------------------------------------------------------------------ */
/* Roadmaps                                                            */
/* ------------------------------------------------------------------ */

const PEDAGOGY =
  "Teach by chunking: split the material into clusters of ideas that belong together and can be learned in one sitting, ordered so each builds on the ones before (foundations first, then core, then advanced). " +
  "A good cluster holds 3 to 7 related ideas, takes 15 to 60 minutes, and ends with something the student can do or explain.";

const RoadmapSchema = z.object({
  subject: z.string(),
  overview: z.string(),
  strategy: z.array(z.string()),
  clusters: z.array(
    z.object({
      title: z.string(),
      summary: z.string(),
      pageFrom: z.number().int(),
      pageTo: z.number().int(),
      minutes: z.number().int(),
      keyIdeas: z.array(z.string()),
      approach: z.array(z.string()),
      checkpoint: z.string(),
      checkpointAnswer: z.string(),
      level: z.enum(["foundation", "core", "advanced"]),
      dependsOn: z.array(z.number().int()),
    }),
  ),
});
export type RoadmapOut = z.infer<typeof RoadmapSchema>;

const ROADMAP_FIELDS = [
  "- subject: a short name for what is being learned.",
  "- overview: 2 to 4 sentences: what the whole covers and how the clusters connect.",
  "- strategy: 3 to 5 short steps for tackling the whole roadmap (order, pacing across days, when to review, how to know you're ready).",
  "- clusters: usually 4 to 10, in learning order. For each:",
  "  - title: specific, e.g. 'Supply, demand and equilibrium', never 'Part 2'.",
  "  - summary: 2 or 3 plain sentences on what this cluster teaches and why it matters.",
  "  - pageFrom, pageTo: the pages it spans in the material (0 when there is no material).",
  "  - minutes: realistic study time for a student meeting it for the first time.",
  "  - keyIdeas: 3 to 6 specific ideas, terms or skills, each a short phrase.",
  "  - approach: 3 to 5 concrete steps for studying THIS cluster, fitted to its content: e.g. 'Draw the cycle from memory', 'Work the two examples on p. 14 before reading the solution', 'Make cards for the five definitions'. Not generic advice.",
  "  - checkpoint: one question to answer from memory before moving on; checkpointAnswer: a model answer in 1 to 3 sentences.",
  "  - level: foundation, core or advanced.",
  "  - dependsOn: 0-based indices of earlier clusters this one needs.",
];

/** The student's instructions, fenced so they shape the plan without overriding the format. */
const studentBrief = (instructions?: string) =>
  instructions?.trim()
    ? [
        "The student gave these instructions for how to shape it. Follow them (level, goal, deadline, depth, what to focus on or skip, style) as long as the output still matches the fields below:",
        "<student_instructions>",
        instructions.trim().slice(0, 4000),
        "</student_instructions>",
      ].join(NL)
    : "";

export async function buildRoadmap(doc: EngineDoc | null, subject: string, instructions?: string, h?: StreamHandlers): Promise<{ value: RoadmapOut; note?: string }> {
  const blocks: BetaContentBlockParam[] = [];
  let note: string | undefined;
  if (doc) {
    const m = await material([{ doc, pages: doc.pages }], { citations: false, cache: true, h });
    blocks.push(...m.blocks);
    note = m.note;
  }
  const prompt = [
    doc
      ? `Build a study roadmap for this document${subject.trim() ? ` (the student's focus: ${subject.trim()})` : ""}. Cover all of it; page numbers refer to the [Page n] labels.`
      : `Build a study roadmap for learning: ${subject.trim()}. Plan it as a well-structured course a university student could follow on their own.`,
    studentBrief(instructions),
    PEDAGOGY,
    ...ROADMAP_FIELDS,
  ]
    .filter(Boolean)
    .join("\n");
  const value = await structured(RoadmapSchema, [...blocks, ask_(prompt)], { maxTokens: 32_000, effort: "medium", h });
  return { value, note };
}

/** A focused lesson on one cluster, in small steps. */
export async function teachCluster(
  doc: EngineDoc | null,
  subject: string,
  cluster: { title: string; summary: string; keyIdeas: string[]; pages?: { from: number; to: number } },
  outline: string[],
  h: StreamHandlers,
  instructions?: string,
): Promise<string> {
  const blocks: BetaContentBlockParam[] = [];
  if (doc) {
    const pages = cluster.pages ? doc.pages.filter((p) => p.n >= cluster.pages!.from && p.n <= cluster.pages!.to) : doc.pages;
    const m = await material([{ doc, pages: pages.length ? pages : doc.pages }], { citations: false, cache: false, h });
    blocks.push(...m.blocks);
  }
  const prompt = [
    `Teach me the cluster "${cluster.title}" of ${subject}.`,
    `What it covers: ${cluster.summary} Key ideas: ${cluster.keyIdeas.join("; ")}.`,
    `Where it sits in the roadmap: ${outline.map((t, i) => `${i + 1}. ${t}`).join(" · ")}`,
    studentBrief(instructions),
    doc ? "Teach from the material provided, citing pages as (p. n). Add general knowledge only where the material is thin, and say so." : "",
    "Format, in Markdown:",
    "1. One line: what you'll be able to do after this cluster.",
    "2. The ideas as small numbered chunks (## 1 · Name). Each chunk: a plain explanation in 2 to 5 sentences, one concrete example or worked case, and a one-line 'In short:' takeaway.",
    "3. '## How the pieces connect': a short paragraph or a small diagram in a list.",
    "4. '## Check yourself': three questions from easy to hard, with answers hidden in <details><summary>Answer</summary>...</details>.",
    "Keep it tight: about 500 to 900 words. Write maths in LaTeX between $...$.",
  ]
    .filter(Boolean)
    .join("\n");
  return streamText([...blocks, ask_(prompt)], { maxTokens: 8_000, effort: "medium", h });
}
