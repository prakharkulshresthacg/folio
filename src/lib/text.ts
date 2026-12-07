/**
 * Language utilities for the offline engine: sentence splitting, tokenising,
 * a light stemmer, BM25 retrieval and keyphrase scoring. Pure functions, no DOM.
 */

export const STOPWORDS = new Set(
  (
    "a about above after again against all almost also although am among an and another any anyone are aren't around as at " +
    "be became because become becomes been before being below between both but by can cannot could couldn't did didn't do does " +
    "doesn't doing don't down during each either else enough etc even ever every few for from further get gets given gives had " +
    "hadn't has hasn't have haven't having he her here hers herself him himself his how however i if in into is isn't it it's its " +
    "itself just least less let like made make makes many may me might more most much must my myself neither no nor not now of off " +
    "often on once one only onto or other others otherwise our ours ourselves out over own per perhaps rather same she should " +
    "shouldn't since so some such than that that's the their theirs them themselves then there there's therefore these they " +
    "this those though through thus to too toward towards under until up upon us use used uses using very via was wasn't we well " +
    "were weren't what what's when where whether which while who whom whose why will with within without would wouldn't yet you " +
    "your yours yourself yourselves also e.g i.e et al fig figure table chapter section page pp p see shown show shows called " +
    "known example examples include includes including first second third new two three four five can't will won't may might"
  ).split(/\s+/),
);

const ABBREVIATIONS = new Set([
  "e.g", "i.e", "etc", "vs", "dr", "mr", "mrs", "ms", "prof", "fig", "figs", "eq", "eqs", "no", "nos", "vol", "al", "approx",
  "ca", "cf", "st", "jr", "sr", "inc", "ltd", "co", "dept", "est", "min", "max", "sec", "ch", "pp", "ed", "eds", "u.s", "u.k",
]);

/** Repair common PDF extraction damage: ligatures, hyphenated line breaks, stray spacing. */
export function normalizeText(raw: string): string {
  return raw
    .replace(/ﬀ/g, "ff").replace(/ﬁ/g, "fi").replace(/ﬂ/g, "fl").replace(/ﬃ/g, "ffi").replace(/ﬄ/g, "ffl")
    .replace(/[­]/g, "")
    .replace(/(\w)-\s*\n\s*(\w)/g, "$1$2")
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Split prose into sentences without breaking on common abbreviations or decimals. */
export function splitSentences(text: string): string[] {
  // Headings sit on their own line with no closing punctuation. Keep them out of
  // sentences, or "Retrieval practice" glues onto the sentence that follows it.
  const out: string[] = [];
  for (const para of text.split(/\n\s*\n/)) {
    const lines = para
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const body: string[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const short = l.split(/\s+/).length <= 10;
      const open = !/[.!?:;,"'”’)\]]$/.test(l);
      const nextStartsUpper = i + 1 < lines.length && /^["'“‘(\[]?[A-Z0-9]/.test(lines[i + 1]);
      if (short && open && (lines.length === 1 || (body.length === 0 && nextStartsUpper))) continue;
      body.push(l);
    }
    if (body.length) out.push(...splitFlat(body.join(" ")));
  }
  return out;
}

function splitFlat(text: string): string[] {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return [];
  const out: string[] = [];
  let start = 0;
  const re = /[.!?]+["'”’)\]]*\s+(?=["'“‘(\[]?[A-Z0-9])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(flat))) {
    const end = m.index + m[0].length;
    const chunk = flat.slice(start, m.index + 1);
    const lastWord = chunk.trim().split(/\s+/).pop() ?? "";
    const bare = lastWord.replace(/[.!?"'”’)\]]+$/g, "").toLowerCase();
    // Skip abbreviations and single initials ("J. Smith").
    if (ABBREVIATIONS.has(bare) || /^[a-z]$/i.test(bare)) continue;
    out.push(flat.slice(start, end).trim());
    start = end;
  }
  const tail = flat.slice(start).trim();
  if (tail) out.push(tail);
  return out.filter((s) => s.length > 1);
}

export function tokenize(text: string): string[] {
  const words = text.toLowerCase().match(/[a-z0-9À-ɏ][a-z0-9À-ɏ'’-]*/g) ?? [];
  return words.map((w) => w.replace(/['’]s$/, "").replace(/^-+|-+$/g, "")).filter(Boolean);
}

/** A deliberately light English stemmer, enough to match "transports" with "transport". */
export function stem(word: string): string {
  let w = word.toLowerCase();
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) w = w.slice(0, -3) + "y";
  else if (w.endsWith("sses")) w = w.slice(0, -2);
  else if (w.endsWith("es") && /(ch|sh|x|z|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith("ing")) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith("ed")) w = w.slice(0, -2);
  if (w.length > 5 && w.endsWith("ly")) w = w.slice(0, -2);
  if (w.length > 6 && w.endsWith("ation")) w = w.slice(0, -5) + "ate";
  return w;
}

export const contentTokens = (text: string): string[] =>
  tokenize(text).filter((t) => !STOPWORDS.has(t) && t.length > 1 && !/^\d+$/.test(t));

export const stems = (text: string): string[] => contentTokens(text).map(stem);

export function wordCount(text: string): number {
  return (text.match(/\S+/g) ?? []).length;
}

/** Rough token estimate for budgeting model calls (about 4 characters per token). */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

/* ------------------------------------------------------------------ */
/* BM25                                                                */
/* ------------------------------------------------------------------ */

export interface Passage<T> {
  id: string;
  text: string;
  meta: T;
}

export class BM25<T> {
  private docs: { p: Passage<T>; tf: Map<string, number>; len: number }[] = [];
  private df = new Map<string, number>();
  private avg = 0;
  constructor(passages: Passage<T>[], private k1 = 1.4, private b = 0.72) {
    let total = 0;
    for (const p of passages) {
      const toks = stems(p.text);
      const tf = new Map<string, number>();
      for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      this.docs.push({ p, tf, len: toks.length });
      total += toks.length;
    }
    this.avg = this.docs.length ? total / this.docs.length : 0;
  }
  get size(): number {
    return this.docs.length;
  }
  search(query: string, k = 6): { passage: Passage<T>; score: number }[] {
    const q = [...new Set(stems(query))];
    if (!q.length || !this.docs.length) return [];
    const N = this.docs.length;
    const scored = this.docs.map((d) => {
      let s = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        s += (idf * (f * (this.k1 + 1))) / (f + this.k1 * (1 - this.b + (this.b * d.len) / (this.avg || 1)));
      }
      return { passage: d.p, score: s };
    });
    return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
  }
}

/* ------------------------------------------------------------------ */
/* Keyphrases                                                          */
/* ------------------------------------------------------------------ */

export interface Phrase {
  phrase: string;
  score: number;
  count: number;
  /** 1-based page numbers (or unit numbers) where it appears. */
  units: number[];
}

const PHRASE_BREAK = /[^A-Za-z0-9À-ɏ'’\- ]+/;

function candidatePhrases(sentence: string): string[] {
  const out: string[] = [];
  for (const part of sentence.split(PHRASE_BREAK)) {
    const words = part.trim().split(/\s+/).filter(Boolean);
    let run: string[] = [];
    const flush = () => {
      if (run.length) {
        for (let n = 1; n <= Math.min(4, run.length); n++) {
          for (let i = 0; i + n <= run.length; i++) out.push(run.slice(i, i + n).join(" "));
        }
      }
      run = [];
    };
    for (const w of words) {
      const lw = w.toLowerCase().replace(/['’]s$/, "");
      if (STOPWORDS.has(lw) || /^\d+$/.test(lw) || lw.length < 2) flush();
      else run.push(w.replace(/['’]s$/, ""));
    }
    flush();
  }
  return out;
}

/**
 * Score keyphrases across units (pages or chunks) with a TF-IDF flavour,
 * rewarding multi-word phrases and phrases that appear in headings.
 */
export function keyphrases(units: { n: number; text: string; headings?: string[] }[], limit = 40): Phrase[] {
  const stats = new Map<string, { display: Map<string, number>; count: number; units: Set<number> }>();
  const headingStems = new Set(units.flatMap((u) => (u.headings ?? []).flatMap((h) => stems(h))));
  for (const u of units) {
    for (const s of splitSentences(u.text)) {
      for (const cand of candidatePhrases(s)) {
        const key = cand.toLowerCase().split(/\s+/).map(stem).join(" ");
        if (key.length < 3) continue;
        let st = stats.get(key);
        if (!st) stats.set(key, (st = { display: new Map(), count: 0, units: new Set() }));
        st.count++;
        st.units.add(u.n);
        st.display.set(cand, (st.display.get(cand) ?? 0) + 1);
      }
    }
  }
  const N = Math.max(1, units.length);
  const phrases: Phrase[] = [];
  for (const [key, st] of stats) {
    const nWords = key.split(" ").length;
    if (st.count < (nWords === 1 ? 3 : 2)) continue;
    const spread = st.units.size;
    // Prefer phrases concentrated in some units (topical) but repeated.
    const idf = Math.log(1 + N / spread);
    let score = st.count * (0.6 + idf) * (nWords === 1 ? 1 : nWords === 2 ? 2.1 : 2.6);
    if (key.split(" ").some((w) => headingStems.has(w))) score *= 1.35;
    // Most frequent surface form; prefer lower-case unless it is an acronym or proper name.
    const display = [...st.display.entries()].sort((a, b) => b[1] - a[1])[0][0];
    phrases.push({ phrase: display, score, count: st.count, units: [...st.units].sort((a, b) => a - b) });
  }
  phrases.sort((a, b) => b.score - a.score);
  // Remove phrases subsumed by a stronger longer phrase with similar count.
  const kept: Phrase[] = [];
  for (const p of phrases) {
    const lp = p.phrase.toLowerCase();
    const dup = kept.find((k) => {
      const lk = k.phrase.toLowerCase();
      return (lk.includes(lp) && k.count >= p.count * 0.7) || (lp.includes(lk) && p.count < k.count * 0.5);
    });
    if (!dup) kept.push(p);
    if (kept.length >= limit) break;
  }
  return kept;
}

/* ------------------------------------------------------------------ */
/* Similarity helpers                                                  */
/* ------------------------------------------------------------------ */

export function jaccard(a: string, b: string): number {
  const A = new Set(stems(a));
  const B = new Set(stems(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Fraction of the reference's content stems present in the answer. */
export const FILLER = new Set("instead rather simply usually often really actually quite especially particularly certain various several later every single".split(" "));

/** Share of the reference's content words present in the answer. Words in `exclude` (the topic itself) do not count. */
export function coverage(answer: string, reference: string, exclude = ""): { score: number; missing: string[] } {
  const skip = new Set(stems(exclude));
  const ref = [...new Set(contentTokens(reference))].filter(
    (w) => !FILLER.has(w) && !(w.length > 5 && w.endsWith("ly")) && !skip.has(stem(w)),
  );
  const ans = new Set(stems(answer));
  if (!ref.length) return { score: 0, missing: [] };
  const missing: string[] = [];
  let hit = 0;
  for (const w of ref) {
    if (ans.has(stem(w)) || (w.startsWith("re-") && ans.has(stem(w.slice(3))))) hit++;
    else missing.push(w);
  }
  return { score: hit / ref.length, missing };
}

/** Lenient comparison for typed answers: ignores case, punctuation, articles and plural endings. */
export function looselyEqual(a: string, b: string): boolean {
  const norm = (s: string) =>
    tokenize(s)
      .filter((t) => !["a", "an", "the"].includes(t))
      .map(stem)
      .join(" ");
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // Allow one small typo on longer answers.
  if (Math.abs(x.length - y.length) <= 1 && x.length >= 6) return levenshtein(x, y) <= 1;
  return false;
}

export function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

export function shuffle<T>(arr: T[], seed?: number): T[] {
  const a = arr.slice();
  let s = seed ?? Math.floor(Math.random() * 2 ** 31);
  const rand = () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const capitalize = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const sp = cut.lastIndexOf(" ");
  return (sp > n * 0.6 ? cut.slice(0, sp) : cut).replace(/[,;:.\s]+$/, "") + "…";
}

/** Split long plain text into page-like units of about `size` characters at paragraph boundaries. */
export function chunkText(text: string, size = 2800): string[] {
  const paras = text.split(/\n{2,}/);
  const out: string[] = [];
  let cur = "";
  for (const p of paras) {
    if ((cur + "\n\n" + p).length > size && cur) {
      out.push(cur.trim());
      cur = p;
    } else cur = cur ? cur + "\n\n" + p : p;
    while (cur.length > size * 1.6) {
      const cutAt = cur.lastIndexOf(". ", size);
      const idx = cutAt > size * 0.5 ? cutAt + 1 : size;
      out.push(cur.slice(0, idx).trim());
      cur = cur.slice(idx).trim();
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out.length ? out : [text];
}
