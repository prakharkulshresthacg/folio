/**
 * The offline engine. Everything here runs in the browser with no network:
 * extractive summaries, definition mining, cloze cards, quiz generation,
 * retrieval answers with page citations, and answer grading.
 */
import type { CheatSheet, Citation, MapNode, TutorMode } from "../db";
import { uid } from "../db";
import {
  BM25,
  FILLER,
  STOPWORDS,
  capitalize,
  coverage,
  jaccard,
  keyphrases,
  looselyEqual,
  shuffle,
  splitSentences,
  stem,
  stems,
  tokenize,
  truncate,
  wordCount,
  type Phrase,
} from "../text";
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
  TeachBack,
} from "./types";

/* ------------------------------------------------------------------ */
/* Inventory                                                           */
/* ------------------------------------------------------------------ */

interface Sent {
  text: string;
  page: number;
  idx: number;
  score: number;
}

interface Definition {
  term: string;
  definition: string;
  page: number;
  sentence: string;
}

interface Inventory {
  pages: EnginePage[];
  sentences: Sent[];
  phrases: Phrase[];
  defs: Definition[];
  sections: { title: string; from: number; to: number }[];
}

const memo = new Map<string, Inventory>();

export function pagesIn(doc: EngineDoc, range?: PageRange): EnginePage[] {
  if (!range) return doc.pages;
  return doc.pages.filter((p) => p.n >= range.from && p.n <= range.to);
}

function goodSentence(s: string): boolean {
  const w = wordCount(s);
  if (w < 7 || w > 48) return false;
  if (!/^["“(]?[A-Z0-9]/.test(s)) return false;
  if (!/[.!?]["”)]?$/.test(s)) return false;
  if (/https?:\/\/|www\.|@\w+\./i.test(s)) return false;
  const letters = (s.match(/[A-Za-z]/g) ?? []).length;
  if (letters / s.length < 0.68) return false;
  if (/^(figure|fig\.|table|source|copyright|©)/i.test(s)) return false;
  if ((s.match(/\d/g) ?? []).length > s.length * 0.15) return false;
  return true;
}

const PRONOUN_START = /^(it|this|that|these|those|they|he|she|we|you|there|here|such|which|its|their|our|one|each|both|another|other)\b/i;

function cleanTerm(t: string): string {
  return t
    .replace(/^(in (biology|chemistry|physics|economics|psychology|mathematics|general|short|other words|this (chapter|book|course|context)),?\s+)/i, "")
    .replace(/^(the|a|an)\s+/i, "")
    .replace(/[,;:]+$/, "")
    .trim();
}

function plausibleTerm(t: string): boolean {
  const w = t.split(/\s+/).length;
  if (!t || t.length < 2 || w > 6) return false;
  if (PRONOUN_START.test(t)) return false;
  if (/^(what|why|how|when|where|who|if|because|although|however|thus|therefore|first|second|then)\b/i.test(t)) return false;
  if (!/[A-Za-z]{2}/.test(t)) return false;
  if (/[.!?]/.test(t.replace(/\b[A-Z]\./g, ""))) return false;
  return true;
}

function cleanDef(d: string): string {
  let out = d.trim().replace(/\s+/g, " ").replace(/[.;:,]+$/, "");
  out = out.replace(/\s*\((see|cf\.?|fig\.?|figure)[^)]*\)/gi, "");
  return capitalize(out);
}

/** Mine "X is Y", "X refers to Y", "Y is called X" style definitions and acronyms. */
export function mineDefinitions(sentences: Sent[]): Definition[] {
  const out: Definition[] = [];
  const push = (term: string, def: string, s: Sent) => {
    const t = cleanTerm(term);
    const d = cleanDef(def);
    if (!plausibleTerm(t)) return;
    if (wordCount(d) < 4 || wordCount(d) > 45) return;
    if (d.toLowerCase().includes(t.toLowerCase()) && wordCount(d) < 8) return;
    out.push({ term: t, definition: d, page: s.page, sentence: s.text });
  };
  for (const s of sentences) {
    const text = s.text.replace(/[.!?]["”)]?$/, "");
    let m: RegExpMatchArray | null;
    if ((m = text.match(/^(.{2,70}?)\s+(?:is|are)\s+(?:defined as|known as|termed|referred to as)\s+(.+)$/i))) push(m[1], m[2], s);
    else if ((m = text.match(/^(.{2,70}?)\s+(?:refers to|refer to|means|denotes|describes)\s+(.+)$/i))) push(m[1], m[2], s);
    else if ((m = text.match(/^(.{8,160}?)\s+(?:is|are)\s+(?:called|known as|termed|referred to as)\s+(?:an?\s+|the\s+)?([^,;]{2,60})$/i)))
      push(m[2], m[1], s);
    else if ((m = text.match(/^(?:The |An? )?([A-Za-z][\w\s'’()/-]{1,55}?)\s+(?:is|are)\s+((?:an?|the|one of the|any|a type of|a form of)\s+.+)$/i)))
      push(m[1], m[2], s);
    else if ((m = text.match(/^([A-Z][\w'’-]*(?:\s[\w'’-]+){0,2}):\s+(.{20,})$/)) && !/\b(is|are|was|were|helps?|makes?|has|have|can|will)\b/i.test(m[1])) push(m[1], m[2], s);
    // Acronyms: "adenosine triphosphate (ATP)"
    for (const a of s.text.matchAll(/\b((?:[A-Za-z][a-z]+[\s-]){1,6}[A-Za-z][a-z]+)\s+\(([A-Z]{2,7}s?)\)/g)) {
      const long = a[1].trim();
      const short = a[2];
      const initials = long.split(/[\s-]+/).map((w) => w[0].toUpperCase()).join("");
      if (initials.includes(short.replace(/s$/, "").slice(0, 2)))
        out.push({ term: short, definition: capitalize(long), page: s.page, sentence: s.text });
    }
  }
  // Deduplicate by term, keep the longest reasonable definition.
  const byTerm = new Map<string, Definition>();
  for (const d of out) {
    const k = d.term.toLowerCase();
    const prev = byTerm.get(k);
    if (!prev || (wordCount(d.definition) > wordCount(prev.definition) && wordCount(d.definition) < 35)) byTerm.set(k, d);
  }
  return [...byTerm.values()];
}

function buildSections(doc: EngineDoc, pages: EnginePage[]): { title: string; from: number; to: number }[] {
  if (!pages.length) return [];
  const from = pages[0].n;
  const to = pages[pages.length - 1].n;
  const outline = doc.outline.filter((o) => o.page >= from && o.page <= to);
  const top = outline.filter((o) => o.level === Math.min(...outline.map((x) => x.level)));
  const usable = (top.length >= 2 ? top : outline).slice(0, 40);
  if (usable.length >= 2) {
    const secs: { title: string; from: number; to: number }[] = [];
    if (usable[0].page > from) secs.push({ title: "Opening pages", from, to: usable[0].page - 1 });
    usable.forEach((o, i) => {
      const next = usable[i + 1];
      secs.push({ title: o.title, from: o.page, to: next ? Math.max(o.page, next.page - 1) : to });
    });
    // Merge sections that share a page into the earlier one.
    return secs.filter((s, i) => i === 0 || s.from > secs[i - 1].from || s.title !== secs[i - 1].title);
  }
  // No structure: group pages in runs.
  const size = pages.length <= 6 ? 1 : pages.length <= 24 ? 3 : Math.ceil(pages.length / 8);
  const secs: { title: string; from: number; to: number }[] = [];
  for (let i = 0; i < pages.length; i += size) {
    const a = pages[i].n;
    const b = pages[Math.min(pages.length - 1, i + size - 1)].n;
    const heading = pages[i].headings[0];
    secs.push({ title: heading ? truncate(heading, 60) : a === b ? `Page ${a}` : `Pages ${a}–${b}`, from: a, to: b });
  }
  return secs;
}

export function inventory(doc: EngineDoc, range?: PageRange): Inventory {
  const key = `${doc.id}:${range?.from ?? 0}-${range?.to ?? 0}:${doc.pages.length}`;
  const hit = memo.get(key);
  if (hit) return hit;
  const pages = pagesIn(doc, range);
  const phrases = keyphrases(pages, 60);
  const phraseScore = new Map<string, number>();
  const maxScore = phrases[0]?.score ?? 1;
  for (const p of phrases) phraseScore.set(p.phrase.toLowerCase().split(/\s+/).map(stem).join(" "), p.score / maxScore);
  const sentences: Sent[] = [];
  let idx = 0;
  for (const p of pages) {
    const sents = splitSentences(p.text);
    sents.forEach((text, i) => {
      if (!goodSentence(text)) return;
      const st = stems(text);
      const joined = " " + st.join(" ") + " ";
      let score = 0;
      for (const [k, v] of phraseScore) if (joined.includes(" " + k + " ")) score += v;
      score = score / Math.sqrt(Math.max(8, st.length));
      if (i < 2) score *= 1.15;
      if (/\b(important|key|essential|main|principle|therefore|because|results? in|leads? to|causes?)\b/i.test(text)) score *= 1.12;
      sentences.push({ text, page: p.n, idx: idx++, score });
    });
  }
  const inv: Inventory = {
    pages,
    sentences,
    phrases,
    defs: mineDefinitions(sentences),
    sections: buildSections(doc, pages),
  };
  memo.set(key, inv);
  if (memo.size > 24) memo.delete(memo.keys().next().value as string);
  return inv;
}

/** Maximal-marginal-relevance pick of `n` sentences, returned in document order. */
function pick(sents: Sent[], n: number, maxWords = 999): Sent[] {
  const ranked = sents.filter((s) => wordCount(s.text) <= maxWords).sort((a, b) => b.score - a.score);
  const chosen: Sent[] = [];
  for (const s of ranked) {
    if (chosen.length >= n) break;
    if (chosen.some((c) => jaccard(c.text, s.text) > 0.42)) continue;
    chosen.push(s);
  }
  return chosen.sort((a, b) => a.idx - b.idx);
}

const GENERIC = new Set(
  ("process information study time way students student material idea ideas problem problems practice learning session sessions " +
   "example result results type types part parts form forms method approach case number level people thing things use work point " +
   "fact research finding question questions answer answers data system model value change effect effects topic topics chapter " +
   "section page pages day days week weeks term terms kind lot area areas group groups set order role factor factors amount " +
   "store study's reading means way ways step steps help task tasks already know knows make makes feel feels become becomes give " +
   "gives keep keeps find found need needs take takes good better best new long high low large small many much first second next " +
   "last likely same different whole single simple easy hard spaced encoded").split(/\s+/),
);

/** Card-worthy terms in priority order: mined definitions, then multi-word phrases, then heading words and proper nouns. */
function strongTerms(inv: Inventory): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string) => {
    const k = t.toLowerCase();
    if (seen.has(k) || t.length < 3) return;
    seen.add(k);
    out.push(t);
  };
  for (const d of inv.defs) add(d.term);
  const headingWords = new Set(inv.pages.flatMap((p) => p.headings.flatMap((h) => stems(h))));
  for (const p of inv.phrases) {
    const words = p.phrase.split(/\s+/);
    if (words.length >= 2) {
      if (words.every((w) => GENERIC.has(w.toLowerCase()))) continue;
      add(p.phrase);
    } else {
      const w = words[0];
      if (GENERIC.has(w.toLowerCase())) continue;
      const proper = /^[A-Z][a-z]+$/.test(w) && inv.sentences.some((s) => new RegExp(`[a-z,;] ${escapeRe(w)}\\b`).test(s.text));
      if (headingWords.has(stem(w)) || proper || /^[A-Z]{2,}$/.test(w)) add(w);
    }
  }
  return out;
}

/** How a term reads mid-sentence: lowercase when the text itself uses it lowercase. */
function natural(inv: Inventory, term: string): string {
  if (!/^[A-Z][a-z]/.test(term)) return term;
  const low = term[0].toLowerCase() + term.slice(1);
  return inv.sentences.some((x) => x.text.includes(" " + low)) ? low : term;
}

/** Replace a term inside a sentence, keeping sentence-initial capitals right. */
function swapIn(sentence: string, term: string, replacement: string): string {
  const re = new RegExp(`\\b${escapeRe(term)}\\b`, "i");
  return sentence.replace(re, (_m: string, offset: number) => {
    const atStart = offset === 0 || /^["“(]$/.test(sentence.slice(0, offset));
    return atStart ? capitalize(replacement) : replacement;
  });
}

/* ------------------------------------------------------------------ */
/* Breakdown                                                           */
/* ------------------------------------------------------------------ */

export function breakdown(doc: EngineDoc, range?: PageRange): BreakdownResult {
  const inv = inventory(doc, range);
  if (!inv.sentences.length) {
    return {
      tldr: "This document has too little readable text for the offline engine. If it is a scanned PDF, add a Claude key in Settings and turn on Visual mode.",
      overview: "",
      sections: [],
      terms: [],
      examQuestions: [],
    };
  }
  const tldr = pick(inv.sentences, 2, 40).map((s) => s.text).join(" ");
  const overview = pick(inv.sentences, 6, 45).map((s) => s.text).join(" ");
  const sections = inv.sections.map((sec) => {
    const own = inv.sentences.filter((s) => s.page >= sec.from && s.page <= sec.to);
    const lead = pick(own, 2, 42);
    const rest = pick(own.filter((s) => !lead.includes(s)), 4, 34);
    return {
      title: sec.title,
      page: sec.from,
      summary: lead.map((s) => s.text).join(" ") || "No readable prose on these pages.",
      points: rest.map((s) => truncate(s.text, 200)),
    };
  });
  const terms = keyTerms(inv, 24);
  const examQuestions = examQuestionsFor(inv, terms);
  return { tldr, overview, sections, terms, examQuestions };
}

function keyTerms(inv: Inventory, limit: number) {
  const out: { term: string; definition: string; page?: number }[] = [];
  const used = new Set<string>();
  for (const d of inv.defs) {
    if (out.length >= limit) break;
    out.push({ term: d.term, definition: d.definition, page: d.page });
    used.add(d.term.toLowerCase());
  }
  for (const p of inv.phrases) {
    if (out.length >= limit) break;
    const k = p.phrase.toLowerCase();
    if (used.has(k) || p.phrase.length < 4) continue;
    if ([...used].some((u) => u.includes(k) || k.includes(u))) continue;
    const ctx = inv.sentences.filter((s) => s.text.toLowerCase().includes(k)).sort((a, b) => b.score - a.score)[0];
    if (!ctx) continue;
    out.push({ term: p.phrase, definition: ctx.text, page: ctx.page });
    used.add(k);
  }
  return out;
}

function examQuestionsFor(inv: Inventory, terms: { term: string }[]): string[] {
  const qs: string[] = [];
  for (const t of terms.slice(0, 4)) qs.push(`Define ${t.term} and give an example from the material.`);
  for (const s of inv.sections.slice(0, 6)) {
    if (/^pages? \d/i.test(s.title) || /^opening pages$/i.test(s.title)) continue;
    qs.push(`Explain the main ideas of “${truncate(s.title, 70)}” in your own words.`);
  }
  if (terms.length >= 2) qs.push(`Compare and contrast ${terms[0].term} with ${terms[1].term}.`);
  if (terms.length >= 4) qs.push(`How does ${terms[2].term} relate to ${terms[3].term}?`);
  return qs.slice(0, 8);
}

/* ------------------------------------------------------------------ */
/* Flashcards                                                          */
/* ------------------------------------------------------------------ */

export function makeCards(doc: EngineDoc, opts: CardOptions): GenCard[] {
  const inv = inventory(doc, opts.range);
  const focus = opts.focus ? new Set(stems(opts.focus)) : null;
  const relevant = (text: string) => !focus || stems(text).some((s) => focus.has(s));
  const cards: GenCard[] = [];
  const seen = new Set<string>();
  for (const d of inv.defs) {
    if (!relevant(d.term + " " + d.definition)) continue;
    const isAcronym = /^[A-Z]{2,7}s?$/.test(d.term);
    const single = !/\s/.test(d.term);
    const front = isAcronym
      ? `What does ${d.term} stand for?`
      : single
        ? `What is ${/^[A-Z][a-z]+$/.test(d.term) ? d.term.toLowerCase() : d.term}?`
        : `What is meant by “${/^[A-Z][a-z]+ [a-z]/.test(d.term) ? d.term[0].toLowerCase() + d.term.slice(1) : d.term}”?`;
    const key = d.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push({ kind: "basic", front, back: d.definition, page: d.page });
  }
  // Cloze cards from strong sentences, blanking a key phrase.
  const phraseList = strongTerms(inv).filter((p) => p.length >= 4);
  // A definition sentence already became a basic card; blanking it again would repeat that card.
  const defSentences = new Set(inv.defs.map((d) => d.sentence));
  for (const s of pick(inv.sentences.filter((x) => relevant(x.text) && !defSentences.has(x.text)), opts.count * 2, 38)) {
    if (cards.length >= opts.count * 1.4) break;
    const matches = phraseList.filter((p) => new RegExp(`\\b${escapeRe(p)}\\b`, "i").test(s.text));
    // Never blank one word of a longer term that is also in the sentence ("forgetting {{curve}}").
    const whole = matches.filter((p) => !matches.some((o) => o !== p && o.toLowerCase().includes(p.toLowerCase())));
    const hit = whole.find((p) => !seen.has(`cloze:${p.toLowerCase()}`));
    if (!hit) continue;
    const re = new RegExp(`\\b(${escapeRe(hit)})\\b`, "i");
    const m = s.text.match(re);
    if (!m) continue;
    seen.add(`cloze:${hit.toLowerCase()}`);
    cards.push({ kind: "cloze", front: s.text.replace(re, "{{$1}}"), back: m[1], page: s.page });
  }
  return interleave(cards).slice(0, opts.count);
}

function interleave(cards: GenCard[]): GenCard[] {
  const basic = cards.filter((c) => c.kind === "basic");
  const cloze = cards.filter((c) => c.kind === "cloze");
  const out: GenCard[] = [];
  while (basic.length || cloze.length) {
    if (basic.length) out.push(basic.shift()!);
    if (basic.length) out.push(basic.shift()!);
    if (cloze.length) out.push(cloze.shift()!);
  }
  return out.sort((a, b) => (a.page ?? 0) - (b.page ?? 0));
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/* ------------------------------------------------------------------ */
/* Quizzes                                                             */
/* ------------------------------------------------------------------ */

export function makeQuiz(doc: EngineDoc, opts: QuizOptions): GenQuestion[] {
  const inv = inventory(doc, opts.range);
  const focus = opts.focus ? new Set(stems(opts.focus)) : null;
  const relevant = (text: string) => !focus || stems(text).some((s) => focus.has(s));
  const defs = inv.defs.filter((d) => relevant(d.term + " " + d.definition));
  const termPool = strongTerms(inv).slice(0, 40);
  const defTerms = new Set(inv.defs.map((d) => d.term.toLowerCase()));
  const sents = pick(inv.sentences.filter((s) => relevant(s.text)), Math.max(opts.count * 3, 12), 40);
  const types = opts.types.length ? opts.types : (["mcq", "tf", "fill", "short"] as const);
  const out: GenQuestion[] = [];
  const usedSent = new Set<number>();
  const usedTerm = new Set<string>();
  // Sentences whose content a question already revealed (definition sources).
  const usedText = new Set<string>();
  const free = (x: { idx: number; text: string }) => !usedSent.has(x.idx) && !usedText.has(x.text);

  const distractors = (answer: string, pool: string[], n: number) => {
    const aw = answer.split(/\s+/).length;
    return shuffle(
      pool.filter((t) => t.toLowerCase() !== answer.toLowerCase() && !t.toLowerCase().includes(answer.toLowerCase()) && !answer.toLowerCase().includes(t.toLowerCase())),
    )
      .sort(
        (a, b) =>
          Number(defTerms.has(b.toLowerCase())) - Number(defTerms.has(a.toLowerCase())) ||
          Math.abs(a.split(/\s+/).length - aw) - Math.abs(b.split(/\s+/).length - aw),
      )
      .slice(0, n);
  };

  const makeMcq = (): GenQuestion | null => {
    const d = defs.find((x) => !usedTerm.has(x.term.toLowerCase()));
    if (d) {
      const ds = distractors(d.term, termPool, 3);
      if (ds.length === 3) {
        usedTerm.add(d.term.toLowerCase());
        usedText.add(d.sentence);
        const options = shuffle([d.term, ...ds]).map(capitalize);
        const correct = capitalize(d.term);
        return {
          type: "mcq",
          prompt: `Which term matches this description? “${truncate(d.definition, 220)}”`,
          options,
          answer: String(options.indexOf(correct)),
          explanation: `Page ${d.page}: ${d.sentence}`,
          page: d.page,
          topic: d.term,
        };
      }
    }
    // Cloze-style multiple choice.
    for (const s of sents) {
      if (!free(s)) continue;
      const hit = termPool.find((t) => new RegExp(`\\b${escapeRe(t)}\\b`, "i").test(s.text) && !usedTerm.has(t.toLowerCase()));
      if (!hit) continue;
      const ds = distractors(hit, termPool, 3);
      if (ds.length < 3) continue;
      usedSent.add(s.idx);
      usedTerm.add(hit.toLowerCase());
      const options = shuffle([hit, ...ds]).map((t) => natural(inv, t));
      const correct = natural(inv, hit);
      return {
        type: "mcq",
        prompt: `Complete the statement: “${s.text.replace(new RegExp(`\\b${escapeRe(hit)}\\b`, "i"), "_____")}”`,
        options,
        answer: String(options.indexOf(correct)),
        explanation: `Page ${s.page}: ${s.text}`,
        page: s.page,
        topic: hit,
      };
    }
    return null;
  };

  const makeTf = (): GenQuestion | null => {
    for (const s of sents) {
      if (!free(s)) continue;
      const makeFalse = out.filter((q) => q.type === "tf" && q.answer === "true").length > out.filter((q) => q.type === "tf" && q.answer === "false").length;
      if (makeFalse) {
        const hit = termPool.find((t) => new RegExp(`\\b${escapeRe(t)}\\b`, "i").test(s.text));
        const swap = hit ? distractors(hit, termPool, 1)[0] : undefined;
        if (!hit || !swap) continue;
        usedSent.add(s.idx);
        return {
          type: "tf",
          prompt: swapIn(s.text, hit, natural(inv, swap)),
          answer: "false",
          explanation: `False. Page ${s.page} says: ${s.text}`,
          page: s.page,
          topic: hit,
        };
      }
      usedSent.add(s.idx);
      return { type: "tf", prompt: s.text, answer: "true", explanation: `True, as stated on page ${s.page}.`, page: s.page };
    }
    return null;
  };

  const makeFill = (): GenQuestion | null => {
    for (const s of sents) {
      if (!free(s)) continue;
      const hit = termPool.find((t) => new RegExp(`\\b${escapeRe(t)}\\b`, "i").test(s.text) && !usedTerm.has(t.toLowerCase()));
      if (!hit) continue;
      usedSent.add(s.idx);
      usedTerm.add(hit.toLowerCase());
      const m = s.text.match(new RegExp(`\\b(${escapeRe(hit)})\\b`, "i"));
      return {
        type: "fill",
        prompt: s.text.replace(new RegExp(`\\b${escapeRe(hit)}\\b`, "i"), "_____"),
        answer: m ? m[1] : hit,
        explanation: `Page ${s.page}: ${s.text}`,
        page: s.page,
        topic: hit,
      };
    }
    return null;
  };

  const makeShort = (): GenQuestion | null => {
    const d = defs.find((x) => !usedTerm.has(x.term.toLowerCase()));
    if (d) {
      usedTerm.add(d.term.toLowerCase());
      usedText.add(d.sentence);
      return {
        type: "short",
        prompt: `In your own words, explain ${d.term}.`,
        answer: d.definition,
        explanation: `Page ${d.page}: ${d.sentence}`,
        page: d.page,
        topic: d.term,
      };
    }
    const sec = inv.sections.find((x) => !usedTerm.has(`sec:${x.title}`) && !/^(pages?|opening)/i.test(x.title));
    if (!sec) return null;
    usedTerm.add(`sec:${sec.title}`);
    const ref = pick(inv.sentences.filter((s) => s.page >= sec.from && s.page <= sec.to), 2, 40);
    if (!ref.length) return null;
    return {
      type: "short",
      prompt: `Summarise the key idea of “${truncate(sec.title, 70)}”.`,
      answer: ref.map((s) => s.text).join(" "),
      explanation: `See pages ${sec.from}–${sec.to}.`,
      page: sec.from,
      topic: sec.title,
    };
  };

  const makers: Record<string, () => GenQuestion | null> = { mcq: makeMcq, tf: makeTf, fill: makeFill, short: makeShort };
  let stall = 0;
  let i = 0;
  while (out.length < opts.count && stall < types.length * 2) {
    const t = types[i++ % types.length];
    const q = makers[t]();
    if (q) {
      out.push(q);
      stall = 0;
    } else stall++;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Grading                                                             */
/* ------------------------------------------------------------------ */

export function grade(question: { type: string; prompt: string; answer: string; options?: string[]; topic?: string }, given: string): Graded {
  const g = given.trim();
  if (question.type === "mcq") {
    const ok = g === question.answer;
    return { score: ok ? 1 : 0, correct: ok, feedback: ok ? "Correct." : `The answer is “${question.options?.[Number(question.answer)] ?? ""}”.` };
  }
  if (question.type === "tf") {
    const ok = g.toLowerCase() === question.answer.toLowerCase();
    return { score: ok ? 1 : 0, correct: ok, feedback: ok ? "Correct." : `It is ${question.answer}.` };
  }
  if (question.type === "fill") {
    const ok = looselyEqual(g, question.answer);
    return { score: ok ? 1 : 0, correct: ok, feedback: ok ? "Correct." : `Expected “${question.answer}”.` };
  }
  if (!g) return { score: 0, correct: false, feedback: "No answer given." };
  const { score, missing } = coverage(g, question.answer, question.topic ?? "");
  const scaled = Math.min(1, score * 1.35);
  const ok = scaled >= 0.6;
  const miss = [...new Set(missing)].slice(0, 6);
  return {
    score: Math.round(scaled * 100) / 100,
    correct: ok,
    feedback: ok
      ? miss.length
        ? `Good. You could also mention: ${miss.join(", ")}.`
        : "Good. You covered the key ideas."
      : `Missing key ideas: ${miss.join(", ") || "most of the reference answer"}. Compare with the reference below.`,
  };
}

const TEACH_SKIP = new Set(
  "finding findings amount produce produces better same result results example thing things kind ways part parts case cases called known".split(" "),
);

export function teachBack(doc: EngineDoc, topic: string, explanation: string): TeachBack {
  const inv = inventory(doc);
  const tlist = stems(topic);
  const tstems = new Set(tlist);
  const all = inv.sentences.filter((s) => {
    const st = new Set(stems(s.text));
    return tlist.length > 0 && tlist.every((x) => st.has(x));
  });
  const any = inv.sentences.filter((s) => stems(s.text).some((x) => tstems.has(x)));
  const related = (all.length ? all : any).sort((a, b) => b.score - a.score).slice(0, 3);
  const def = inv.defs.find((d) => jaccard(d.term, topic) > 0.5);
  const reference = [def?.definition ?? "", ...related.map((s) => s.text)].join(" ");
  if (!reference.trim()) {
    return { score: 0, covered: [], missing: [], feedback: `Folio could not find “${topic}” in this document. Try a term from its key terms list.` };
  }
  // Concepts the source ties to this topic: named terms first, then its most repeated content words.
  const pool: string[] = [];
  const taken = new Set<string>(tlist);
  const refLower = reference.toLowerCase();
  for (const t of strongTerms(inv)) {
    if (pool.length >= 4) break;
    const st = stems(t);
    if (!st.length || st.every((x) => tstems.has(x)) || !refLower.includes(t.toLowerCase())) continue;
    pool.push(t);
    st.forEach((x) => taken.add(x));
  }
  const freq = new Map<string, { word: string; n: number }>();
  for (const w of tokenize(reference)) {
    if (w.length < 4 || STOPWORDS.has(w) || FILLER.has(w) || TEACH_SKIP.has(w) || (w.length > 5 && w.endsWith("ly"))) continue;
    const k = stem(w);
    if (taken.has(k)) continue;
    const e = freq.get(k);
    if (e) e.n++;
    else freq.set(k, { word: w, n: 1 });
  }
  for (const { word } of [...freq.values()].sort((a, b) => b.n - a.n)) {
    if (pool.length >= 9) break;
    pool.push(word);
  }
  const exp = new Set(stems(explanation));
  const covered: string[] = [];
  const missing: string[] = [];
  // A multi-word concept counts when most of its words are there ("retention" for "long-term retention").
  for (const t of pool) {
    const st = stems(t);
    const hit = st.filter((s) => exp.has(s)).length;
    (hit >= Math.ceil(st.length / 2) ? covered : missing).push(t);
  }
  const score = pool.length ? covered.length / pool.length : 0;
  return {
    score,
    covered,
    missing: missing.slice(0, 8),
    feedback:
      score >= 0.7
        ? "Strong explanation. You hit most ideas the source connects to this topic."
        : score >= 0.4
          ? "Partly there. Work the missing ideas into your explanation and try again."
          : "This explanation misses most of what the source says. Reread the cited pages, then teach it again.",
  };
}

/* ------------------------------------------------------------------ */
/* Retrieval answers                                                   */
/* ------------------------------------------------------------------ */

function passagesOf(docs: EngineDoc[]) {
  const passages: { id: string; text: string; meta: { docId: string; page: number } }[] = [];
  for (const d of docs) {
    for (const p of d.pages) {
      const paras = p.text.split(/\n{2,}|(?<=[.!?])\n/).map((x) => x.trim()).filter((x) => x.length > 40);
      let buf = "";
      let k = 0;
      for (const para of paras.length ? paras : [p.text]) {
        buf = buf ? buf + " " + para : para;
        if (buf.length > 520) {
          passages.push({ id: `${d.id}:${p.n}:${k++}`, text: buf, meta: { docId: d.id, page: p.n } });
          buf = "";
        }
      }
      if (buf.trim()) passages.push({ id: `${d.id}:${p.n}:${k}`, text: buf, meta: { docId: d.id, page: p.n } });
    }
  }
  return passages;
}

const indexCache = new Map<string, BM25<{ docId: string; page: number }>>();

export function searchDocs(docs: EngineDoc[], query: string, k = 8) {
  const key = docs.map((d) => `${d.id}:${d.pages.length}`).join("|");
  let idx = indexCache.get(key);
  if (!idx) {
    idx = new BM25(passagesOf(docs));
    indexCache.set(key, idx);
    if (indexCache.size > 8) indexCache.delete(indexCache.keys().next().value as string);
  }
  return idx.search(query, k);
}

const MODE_LEAD: Record<TutorMode, string> = {
  answer: "From your material:",
  tutor: "Let's work it out from your material.",
  simple: "In plain words, from your material:",
  coach: "Exam angle, from your material:",
};

export function ask(input: AskInput): AskResult {
  const q = input.question.trim();
  const hits = searchDocs(input.docs, q, 6);
  if (!hits.length) {
    return {
      text: "I couldn't find this in your material. Try different words, or add a Claude key in Settings for answers that go beyond the text.",
      citations: [],
    };
  }
  const qStems = new Set(stems(q));
  const citations: Citation[] = [];
  const lines: string[] = [];
  const top = hits[0].score;
  for (const h of hits.filter((x) => x.score >= top * 0.35).slice(0, 3)) {
    const best = splitSentences(h.passage.text)
      .map((s) => ({ s, sc: stems(s).filter((x) => qStems.has(x)).length / Math.sqrt(Math.max(6, wordCount(s))) }))
      .sort((a, b) => b.sc - a.sc)
      .slice(0, 2)
      .map((x) => x.s)
      .filter((s) => wordCount(s) >= 5);
    if (!best.length) continue;
    const quote = best.join(" ");
    if (lines.some((l) => jaccard(l, quote) > 0.5)) continue;
    citations.push({ docId: h.passage.meta.docId, page: h.passage.meta.page, quote: truncate(quote, 300) });
    lines.push(`- ${quote} ⟦${citations.length}⟧`);
  }
  if (!lines.length) return { text: "I found related pages but no sentence that answers this directly. Open the cited pages or rephrase.", citations: [] };
  let text = `${MODE_LEAD[input.mode]}\n\n${lines.join("\n")}`;
  if (input.mode === "tutor") text += "\n\nTry this: before reading the passages, write one sentence answer of your own, then check it against them.";
  if (input.mode === "coach") text += "\n\nPractice it: turn the first passage into a question and answer it without looking.";
  return { text, citations };
}

export function explainSelection(doc: EngineDoc, selection: string): string {
  const inv = inventory(doc);
  const sel = selection.trim();
  const selStems = new Set(stems(sel));
  const defs = inv.defs.filter((d) => stems(d.term).some((s) => selStems.has(s))).slice(0, 4);
  const hits = searchDocs([doc], sel, 4).filter((h) => !h.passage.text.includes(sel.slice(0, 40)));
  const parts: string[] = [];
  parts.push(`**Selected:** “${truncate(sel, 240)}”`);
  if (defs.length) {
    parts.push("**Terms in it**");
    parts.push(defs.map((d) => `- **${d.term}**: ${d.definition} (p. ${d.page})`).join("\n"));
  }
  if (hits.length) {
    parts.push("**Where the document says more**");
    parts.push(hits.slice(0, 3).map((h) => `- p. ${h.passage.meta.page}: ${truncate(h.passage.text, 220)}`).join("\n"));
  }
  if (!defs.length && !hits.length) parts.push("No related passages found. A Claude key gives full explanations of any selection.");
  return parts.join("\n\n");
}

/* ------------------------------------------------------------------ */
/* Notes, mind map, audio overview                                     */
/* ------------------------------------------------------------------ */

export function makeNotes(doc: EngineDoc, range: PageRange, style: "cornell" | "outline"): string {
  const b = breakdown(doc, range);
  const lines: string[] = [`# ${doc.title}`, ""];
  if (style === "cornell") {
    for (const s of b.sections) {
      lines.push(`## ${s.title} · p. ${s.page}`, "", "| Cue | Notes |", "| --- | --- |");
      const cue = s.title.endsWith("?") ? s.title : `What is the main point of “${truncate(s.title, 50)}”?`;
      lines.push(`| ${cue} | ${s.summary.replace(/\|/g, "/")} |`);
      for (const p of s.points.slice(0, 3)) {
        const key = keyphrases([{ n: 1, text: p }], 1)[0]?.phrase;
        lines.push(`| ${key ? capitalize(key) : "Detail"} | ${p.replace(/\|/g, "/")} |`);
      }
      lines.push("");
    }
    lines.push("## Summary", "", b.overview || b.tldr);
  } else {
    for (const s of b.sections) {
      lines.push(`## ${s.title} · p. ${s.page}`, "", `- ${s.summary}`);
      for (const p of s.points) lines.push(`  - ${p}`);
      lines.push("");
    }
    if (b.terms.length) {
      lines.push("## Key terms", "");
      for (const t of b.terms.slice(0, 15)) lines.push(`- **${t.term}**: ${truncate(t.definition, 200)}${t.page ? ` (p. ${t.page})` : ""}`);
    }
  }
  return lines.join("\n");
}

export function makeMap(doc: EngineDoc): MapNode {
  const inv = inventory(doc);
  const root: MapNode = { id: uid(), label: doc.title, children: [] };
  const secs = inv.sections.filter((s) => !/^opening pages$/i.test(s.title)).slice(0, 8);
  const used = new Set<string>();
  const strong = strongTerms(inv);
  for (const sec of secs) {
    const inSec = (page: number) => page >= sec.from && page <= sec.to;
    const kids: MapNode[] = [];
    // Defined terms first: they are the concepts the section actually names.
    for (const d of inv.defs) {
      if (kids.length >= 4) break;
      if (!inSec(d.page) || used.has(d.term.toLowerCase())) continue;
      used.add(d.term.toLowerCase());
      kids.push({ id: uid(), label: truncate(d.term, 36), page: d.page, children: [] });
    }
    for (const t of strong) {
      if (kids.length >= 4) break;
      // Lone lowercase words make vague map nodes; keep named and multi-word concepts.
      if (!/\s/.test(t) && !/^[A-Z]/.test(t)) continue;
      const k = t.toLowerCase();
      if (used.has(k) || [...used].some((u) => u.includes(k) || k.includes(u))) continue;
      const where = inv.sentences.find((s) => inSec(s.page) && s.text.toLowerCase().includes(k));
      if (!where) continue;
      used.add(k);
      kids.push({ id: uid(), label: truncate(t, 36), page: where.page, children: [] });
    }
    root.children.push({ id: uid(), label: truncate(sec.title, 48), page: sec.from, children: kids });
  }
  if (!root.children.length) {
    for (const p of inv.phrases.slice(0, 8)) root.children.push({ id: uid(), label: p.phrase, page: p.units[0], children: [] });
  }
  return root;
}

export function podcast(doc: EngineDoc, range: PageRange): PodcastLine[] {
  const b = breakdown(doc, range);
  const lines: PodcastLine[] = [
    { speaker: "A", text: `Welcome to your audio overview of ${doc.title}.` },
    { speaker: "B", text: b.tldr || "Let's walk through it section by section." },
  ];
  for (const s of b.sections.slice(0, 10)) {
    lines.push({ speaker: "A", text: `Next up: ${s.title}. What should we remember here?` });
    lines.push({ speaker: "B", text: s.summary });
    if (s.points[0]) lines.push({ speaker: "A", text: `And one detail worth holding on to: ${s.points[0]}` });
  }
  if (b.terms.length) {
    lines.push({ speaker: "B", text: `Before we finish, three terms to know: ${b.terms.slice(0, 3).map((t) => t.term).join(", ")}.` });
  }
  lines.push({ speaker: "A", text: "That's the overview. Now test yourself with the flashcards." });
  return lines;
}


/* ------------------------------------------------------------------ */
/* Cheat sheet                                                         */
/* ------------------------------------------------------------------ */

const FORMULA = /[=≈≤≥≠∝]|[\\](frac|sum|int|sqrt)|\^\d|[∑∫√∂∇]/;
const TRAP = /\b(common (mistake|error|misconception)|be careful|careful|do not confuse|don't confuse|not the same|is not|are not|unlike|however|except|exception|note that|beware|often mistaken)\b/i;

/** The whole document squeezed onto one page, built from its own sentences. */
export function makeSheet(doc: EngineDoc): CheatSheet {
  const b = breakdown(doc);
  const inv = inventory(doc);
  const short = (t: string, n: number) => truncate(t.replace(/\s+/g, " ").trim(), n);
  const blocks = b.sections
    .filter((sec) => !/^opening pages$/i.test(sec.title))
    .slice(0, 8)
    .map((sec) => ({
      title: short(sec.title, 48),
      page: sec.page,
      lines: (sec.points.length ? sec.points : [sec.summary]).slice(0, 3).map((l) => short(l, 130)),
    }));
  const terms = b.terms.slice(0, 12).map((t) => ({ term: short(t.term, 40), def: short(t.definition, 120), page: t.page }));
  const seen = new Set<string>();
  const formulas: CheatSheet["formulas"] = [];
  for (const pg of doc.pages) {
    for (const raw of pg.text.split(/\n+/)) {
      const line = raw.trim();
      if (formulas.length >= 8) break;
      if (line.length < 5 || line.length > 140 || !FORMULA.test(line) || wordCount(line) > 22) continue;
      const k = line.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      formulas.push({ expr: line, note: "", page: pg.n });
    }
  }
  const traps = inv.sentences
    .filter((x) => TRAP.test(x.text) && wordCount(x.text) <= 32)
    .sort((a, c) => c.score - a.score)
    .slice(0, 4)
    .map((x) => short(x.text, 140));
  return {
    core: short(b.tldr, 220),
    blocks,
    terms,
    formulas,
    traps,
    recall: b.examQuestions.slice(0, 5),
  };
}
