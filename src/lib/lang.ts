import { db, uid, type LangPara, type LangSentence, type LangText, type LangWord } from "./db";
import * as claude from "./engine/claude";
import { claudeOn } from "./settings";

/*
 * Language reading: Claude writes an original text in the language you are
 * learning, then translates it sentence by sentence and word by word. The job
 * runs outside React and saves as it goes, so you can read the first
 * paragraphs while the rest are still being translated.
 */

export const LANGS: { code: string; name: string; tts: string }[] = [
  { code: "es", name: "Spanish", tts: "es-ES" },
  { code: "fr", name: "French", tts: "fr-FR" },
  { code: "de", name: "German", tts: "de-DE" },
  { code: "it", name: "Italian", tts: "it-IT" },
  { code: "pt", name: "Portuguese", tts: "pt-BR" },
  { code: "nl", name: "Dutch", tts: "nl-NL" },
  { code: "sv", name: "Swedish", tts: "sv-SE" },
  { code: "pl", name: "Polish", tts: "pl-PL" },
  { code: "ru", name: "Russian", tts: "ru-RU" },
  { code: "el", name: "Greek", tts: "el-GR" },
  { code: "tr", name: "Turkish", tts: "tr-TR" },
  { code: "ar", name: "Arabic", tts: "ar-SA" },
  { code: "hi", name: "Hindi", tts: "hi-IN" },
  { code: "ja", name: "Japanese", tts: "ja-JP" },
  { code: "zh", name: "Chinese (Mandarin)", tts: "zh-CN" },
  { code: "ko", name: "Korean", tts: "ko-KR" },
  { code: "la", name: "Latin", tts: "it-IT" },
  { code: "en", name: "English", tts: "en-GB" },
];

export const langName = (code: string) => LANGS.find((l) => l.code === code)?.name ?? code;
export const ttsCode = (code: string) => LANGS.find((l) => l.code === code)?.tts ?? code;
/** Scripts written right to left. */
export const isRtl = (code: string) => code === "ar";

export const FORMS = ["Fable", "Short story", "Saga", "Epic (opus)", "Sonnet cycle", "Poem", "Essay", "Dialogue", "Letter", "Myth", "Diary", "News article"];
export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];
export const LEVEL_NOTE: Record<string, string> = {
  A1: "Beginner",
  A2: "Elementary",
  B1: "Intermediate",
  B2: "Upper intermediate",
  C1: "Advanced",
  C2: "Mastery",
};
export const LENGTHS = [100, 300, 800, 1500, 3000, 5000];

export const wordCount = (t: LangText) => t.paras.reduce((n, p) => n + (p.heading ? 0 : p.src.split(/\s+/).filter(Boolean).length), 0);
export const translatedShare = (t: LangText) => {
  const body = t.paras.length || 1;
  return t.paras.filter((p) => p.sentences).length / body;
};

/* ------------------------------------------------------------------ */
/* Jobs                                                                */
/* ------------------------------------------------------------------ */

const running = new Map<string, AbortController>();
const statusListeners = new Set<() => void>();
const live = new Map<string, string>();

/** Live status lines for texts being written, e.g. "Writing… 420 words". */
export function jobStatus(id: string): string | undefined {
  return live.get(id);
}
export function onJobStatus(l: () => void): () => void {
  statusListeners.add(l);
  return () => statusListeners.delete(l);
}
function setStatus(id: string, s: string | undefined) {
  if (s === undefined) live.delete(id);
  else live.set(id, s);
  statusListeners.forEach((l) => l());
}
export const isRunning = (id: string) => running.has(id);

export interface NewText {
  lang: string;
  native: string;
  form: string;
  level: string;
  target: number;
  topic: string;
}

export async function createText(opts: NewText): Promise<string> {
  if (!claudeOn()) throw new Error("Writing new texts needs Claude. Add your API key in Settings.");
  const rec: LangText = {
    id: uid(),
    title: `${opts.form} in ${langName(opts.lang)}`,
    ...opts,
    paras: [],
    status: "writing",
    saved: [],
    createdAt: Date.now(),
  };
  await db.texts.add(rec);
  void run(rec.id);
  return rec.id;
}

/** Writes (if needed) and translates every paragraph not yet translated. */
export async function run(id: string): Promise<void> {
  if (running.has(id)) return;
  const ctrl = new AbortController();
  running.set(id, ctrl);
  try {
    let rec = await db.texts.get(id);
    if (!rec) return;
    const L = langName(rec.lang);
    const N = langName(rec.native);
    if (!rec.paras.length) {
      await db.texts.update(id, { status: "writing", error: undefined });
      const out = await claude.writeLangText(
        { langName: L, nativeName: N, form: rec.form, level: rec.level, words: rec.target, topic: rec.topic },
        { signal: ctrl.signal, onText: (t) => setStatus(id, `Writing… ${t.split(/\s+/).length} words`), onStatus: (s) => setStatus(id, s) },
      );
      await db.texts.update(id, { title: out.title, paras: out.paras });
      rec = (await db.texts.get(id))!;
    }
    await db.texts.update(id, { status: "translating", error: undefined });
    // Batches of about 220 words, three requests at a time.
    const todo: number[][] = [];
    let batch: number[] = [];
    let size = 0;
    rec.paras.forEach((p, i) => {
      if (p.sentences) return;
      const n = p.src.split(/\s+/).length;
      if (batch.length && size + n > 220) {
        todo.push(batch);
        batch = [];
        size = 0;
      }
      batch.push(i);
      size += n;
    });
    if (batch.length) todo.push(batch);
    let done = 0;
    const total = todo.length;
    setStatus(id, `Translating word by word… 0 of ${total}`);
    const worker = async () => {
      while (todo.length) {
        if (ctrl.signal.aborted) return;
        const idx = todo.shift()!;
        const fresh = (await db.texts.get(id))!;
        const result = await claude.glossLang(
          idx.map((i) => fresh.paras[i].src),
          L,
          N,
          { signal: ctrl.signal },
        );
        await db.transaction("rw", db.texts, async () => {
          const cur = (await db.texts.get(id))!;
          const paras = cur.paras.slice();
          idx.forEach((pi, k) => {
            const got = result[k];
            if (got) paras[pi] = { ...paras[pi], sentences: got.sentences.map(clean) };
          });
          await db.texts.update(id, { paras });
        });
        done++;
        setStatus(id, `Translating word by word… ${done} of ${total}`);
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    const final = (await db.texts.get(id))!;
    const missing = final.paras.some((p) => !p.sentences);
    await db.texts.update(id, missing ? { status: "error", error: "Some paragraphs came back untranslated. Press Continue to finish them." } : { status: "ready" });
  } catch (err) {
    const e = claude.toAIError(err);
    await db.texts.update(id, { status: "error", error: e.kind === "aborted" ? "Stopped. Press Continue to finish." : e.message });
  } finally {
    running.delete(id);
    setStatus(id, undefined);
  }
}

export function stop(id: string) {
  running.get(id)?.abort();
}

function clean(s: LangSentence): LangSentence {
  return {
    src: s.src,
    tr: s.tr,
    words: s.words
      .filter((w) => w.w.trim())
      .map((w): LangWord => ({ ...w, w: w.w.trim(), t: w.t.filter((n) => Number.isInteger(n) && n >= 0) })),
  };
}

/** On load: texts left half-done by a closed tab show as stopped. */
export async function markStale(): Promise<void> {
  const stale = await db.texts.where("createdAt").above(0).filter((t) => (t.status === "writing" || t.status === "translating") && !running.has(t.id)).toArray();
  for (const t of stale) await db.texts.update(t.id, { status: "error", error: "Stopped when the page closed. Press Continue to finish." });
}

/* ------------------------------------------------------------------ */
/* Rendering helpers                                                   */
/* ------------------------------------------------------------------ */

export interface Seg {
  text: string;
  /** Index into sentence.words, when this piece is a word. */
  wi?: number;
}

/** Splits a sentence into word pieces and the text between them. */
export function segment(s: LangSentence): Seg[] {
  const out: Seg[] = [];
  const spaced = /\s/.test(s.src.trim());
  let at = 0;
  s.words.forEach((w, wi) => {
    let pos = -1;
    let from = at;
    while (from <= s.src.length) {
      const k = s.src.indexOf(w.w, from);
      if (k < 0) break;
      const before = s.src[k - 1] ?? " ";
      const after = s.src[k + w.w.length] ?? " ";
      const letter = /[\p{L}\p{N}]/u;
      if (!spaced || (!letter.test(before) && !letter.test(after)) || /['’-]$/.test(w.w)) {
        pos = k;
        break;
      }
      from = k + 1;
    }
    if (pos < 0) return;
    if (pos > at) out.push({ text: s.src.slice(at, pos) });
    out.push({ text: w.w, wi });
    at = pos + w.w.length;
  });
  if (at < s.src.length) out.push({ text: s.src.slice(at) });
  return out;
}

/** Translation split into words (with their spacing) and word positions. */
export function trTokens(tr: string): { text: string; ti?: number }[] {
  let n = 0;
  return tr.split(/(\s+)/).filter((x) => x !== "").map((text) => (/^\s+$/.test(text) ? { text } : { text, ti: n++ }));
}

/* ------------------------------------------------------------------ */
/* Sample                                                              */
/* ------------------------------------------------------------------ */

type W = [w: string, g: string, l: string, p: string, ...t: number[]];
const S = (src: string, tr: string, words: W[]): LangSentence => ({
  src,
  tr,
  words: words.map(([w, g, l, p, ...t]) => ({ w, g, l, p, r: "", t })),
});

function sampleParas(): LangPara[] {
  const p1 = [
    S("Una tortuga vivía al pie de una montaña.", "A turtle lived at the foot of a mountain.", [
      ["Una", "a", "uno", "det", 0], ["tortuga", "turtle", "tortuga", "noun", 1], ["vivía", "lived", "vivir", "verb", 2], ["al", "at the", "al", "prep", 3, 4],
      ["pie", "foot", "pie", "noun", 5], ["de", "of", "de", "prep", 6], ["una", "a", "uno", "det", 7], ["montaña", "mountain", "montaña", "noun", 8],
    ]),
    S("Cada mañana, el viento le decía: «Eres demasiado lenta para subir».", "Every morning, the wind told her: “You are too slow to climb.”", [
      ["Cada", "every", "cada", "det", 0], ["mañana", "morning", "mañana", "noun", 1], ["el", "the", "el", "det", 2], ["viento", "wind", "viento", "noun", 3],
      ["le", "(to) her", "le", "pron", 5], ["decía", "told, used to say", "decir", "verb", 4], ["Eres", "you are", "ser", "verb", 6, 7], ["demasiado", "too", "demasiado", "adv", 8],
      ["lenta", "slow", "lento", "adj", 9], ["para", "to, in order to", "para", "prep", 10], ["subir", "climb", "subir", "verb", 11],
    ]),
  ];
  const p2 = [
    S("La tortuga no contestaba.", "The turtle did not answer.", [
      ["La", "the", "el", "det", 0], ["tortuga", "turtle", "tortuga", "noun", 1], ["no", "not", "no", "adv", 2, 3], ["contestaba", "answered", "contestar", "verb", 4],
    ]),
    S("Daba un paso, y después otro.", "She took one step, and then another.", [
      ["Daba", "took, gave", "dar", "verb", 0, 1], ["un", "one, a", "uno", "det", 2], ["paso", "step", "paso", "noun", 3], ["y", "and", "y", "conj", 4],
      ["después", "then, afterwards", "después", "adv", 5], ["otro", "another", "otro", "det", 6],
    ]),
  ];
  const p3 = [
    S("Un año más tarde, el viento la encontró en la cima, mirando las nubes desde arriba.", "A year later, the wind found her at the summit, watching the clouds from above.", [
      ["Un", "a", "uno", "det", 0], ["año", "year", "año", "noun", 1], ["más", "more", "más", "adv", 2], ["tarde", "later, late", "tarde", "adv", 2],
      ["el", "the", "el", "det", 3], ["viento", "wind", "viento", "noun", 4], ["la", "her", "la", "pron", 6], ["encontró", "found", "encontrar", "verb", 5],
      ["en", "at, in", "en", "prep", 7], ["la", "the", "el", "det", 8], ["cima", "summit", "cima", "noun", 9], ["mirando", "watching", "mirar", "verb", 10],
      ["las", "the", "el", "det", 11], ["nubes", "clouds", "nube", "noun", 12], ["desde", "from", "desde", "prep", 13], ["arriba", "above", "arriba", "adv", 14],
    ]),
    S("«Lento no es lo mismo que quieto», dijo.", "“Slow is not the same as still,” she said.", [
      ["Lento", "slow", "lento", "adj", 0], ["no", "not", "no", "adv", 2], ["es", "is", "ser", "verb", 1], ["lo", "the", "lo", "det", 3],
      ["mismo", "same", "mismo", "adj", 4], ["que", "as, that", "que", "conj", 5], ["quieto", "still", "quieto", "adj", 6], ["dijo", "said", "decir", "verb", 7, 8],
    ]),
  ];
  return [p1, p2, p3].map((sentences) => ({ src: sentences.map((s) => s.src).join(" "), sentences }));
}

/** Adds the built-in Spanish fable once, so the reader works without a key. */
export async function ensureSample(): Promise<void> {
  const has = await db.texts.filter((t) => !!t.sample).count();
  if (has) return;
  const flag = await db.kv.get("langSample");
  if (flag) return;
  await db.kv.put({ key: "langSample", value: true });
  await db.texts.add({
    id: uid(),
    title: "La tortuga y el viento",
    lang: "es",
    native: "en",
    form: "Fable",
    level: "A2",
    topic: "",
    target: 100,
    paras: sampleParas(),
    status: "ready",
    saved: [],
    sample: true,
    createdAt: Date.now(),
  });
}
