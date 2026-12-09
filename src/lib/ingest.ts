import { db, nextCatalog, uid, type DocRecord, type OutlineItem, type PageRecord } from "./db";
import { repoPages } from "./github";
import { extractPdf } from "./pdf";
import { SAMPLE_PAGES, SAMPLE_TITLE } from "./sample";
import { normalizeText, wordCount } from "./text";
import { parseTranscript, videoPages } from "./youtube";

export const MAX_PDF_BYTES = 200 * 1024 * 1024;

function titleFromFile(name: string): string {
  return (
    name
      .replace(/\.[a-z0-9]{1,5}$/i, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim() || "Untitled"
  );
}

/** Split long plain text into "pages" of roughly 450 words at paragraph breaks. */
export function paginate(text: string): { text: string; headings: string[] }[] {
  const paras = normalizeText(text)
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const pages: { text: string; headings: string[] }[] = [];
  let buf: string[] = [];
  let words = 0;
  let heads: string[] = [];
  const flush = () => {
    if (!buf.length) return;
    pages.push({ text: buf.join("\n\n"), headings: heads });
    buf = [];
    words = 0;
    heads = [];
  };
  for (const p of paras) {
    const isHead = /^#{1,3}\s+/.test(p) || (p.length < 80 && !/[.!?:,;]$/.test(p) && /^[A-Z0-9]/.test(p) && p.split(/\s+/).length <= 10);
    if (isHead && words > 150) flush();
    const clean = p.replace(/^#{1,3}\s+/, "");
    if (isHead) heads.push(clean);
    buf.push(clean);
    words += wordCount(clean);
    if (words >= 450) flush();
  }
  flush();
  return pages.length ? pages : [{ text: normalizeText(text), headings: [] }];
}

function outlineFrom(pages: { headings: string[] }[]): OutlineItem[] {
  const out: OutlineItem[] = [];
  pages.forEach((p, i) => p.headings.forEach((h) => out.push({ title: h, page: i + 1, level: /^\d+\.\d/.test(h) ? 2 : 1 })));
  return out;
}

async function saveDoc(rec: DocRecord, pages: { text: string; headings: string[] }[]): Promise<string> {
  const rows: PageRecord[] = pages.map((p, i) => ({ id: `${rec.id}:${i + 1}`, docId: rec.id, n: i + 1, text: p.text, headings: p.headings }));
  await db.transaction("rw", db.docs, db.pages, async () => {
    await db.docs.put(rec);
    await db.pages.bulkPut(rows);
  });
  return rec.id;
}

export async function addText(opts: { title: string; text: string; origin: DocRecord["origin"]; courseId?: string; sample?: boolean }): Promise<string> {
  const pages = paginate(opts.text);
  const now = Date.now();
  const rec: DocRecord = {
    id: uid(),
    catalog: await nextCatalog(),
    title: opts.title.trim() || "Untitled",
    kind: "text",
    origin: opts.origin,
    courseId: opts.courseId,
    createdAt: now,
    openedAt: now,
    pageCount: pages.length,
    lastPage: 1,
    wordCount: pages.reduce((s, p) => s + wordCount(p.text), 0),
    outline: outlineFrom(pages),
    status: "ready",
    sample: opts.sample,
    readPages: [],
  };
  return saveDoc(rec, pages);
}

/** Photo notes: one page per photo, in the order taken. */
export async function addPhotoNotes(opts: { title: string; pages: string[]; courseId?: string }): Promise<string> {
  const pages = opts.pages
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ text, headings: text.split(/\n/).filter((l) => /^#{1,3}\s/.test(l)).map((l) => l.replace(/^#+\s*/, "")).slice(0, 4) }));
  if (!pages.length) throw new Error("None of the photos had readable text.");
  const now = Date.now();
  const rec: DocRecord = {
    id: uid(),
    catalog: await nextCatalog(),
    title: opts.title.trim() || "Photo notes",
    kind: "text",
    origin: "photo",
    courseId: opts.courseId,
    createdAt: now,
    openedAt: now,
    pageCount: pages.length,
    lastPage: 1,
    wordCount: pages.reduce((s, p) => s + wordCount(p.text), 0),
    outline: outlineFrom(pages),
    status: "ready",
    readPages: [],
  };
  return saveDoc(rec, pages);
}

/** A code repository: an overview page, then one page per file. */
export async function addRepo(opts: { title: string; source: string; description: string; files: { path: string; text: string }[]; courseId?: string }): Promise<string> {
  if (!opts.files.length) throw new Error("None of the chosen files had readable text.");
  const pages = repoPages(opts.title, opts.description, opts.files);
  const now = Date.now();
  const rec: DocRecord = {
    id: uid(),
    catalog: await nextCatalog(),
    title: opts.title.trim() || "Repository",
    kind: "text",
    origin: "repo",
    courseId: opts.courseId,
    createdAt: now,
    openedAt: now,
    pageCount: pages.length,
    lastPage: 1,
    wordCount: pages.reduce((s, p) => s + wordCount(p.text), 0),
    outline: pages.map((p, i) => ({ title: p.headings[0], page: i + 1, level: 1 })),
    status: "ready",
    readPages: [],
    repo: { source: opts.source, files: opts.files.length },
  };
  return saveDoc(rec, pages);
}

/** A YouTube video with its transcript. Pages are stretches of the video. */
export async function addVideo(opts: { youtubeId: string; title: string; author?: string; transcript: string; courseId?: string }): Promise<string> {
  const { segments, timed } = parseTranscript(opts.transcript);
  if (!segments.length) throw new Error("Paste the video's transcript first.");
  const { pages, starts } = timed ? videoPages(segments) : { pages: paginate(segments[0].text), starts: [] as number[] };
  const now = Date.now();
  const rec: DocRecord = {
    id: uid(),
    catalog: await nextCatalog(),
    title: opts.title.trim() || "YouTube video",
    kind: "text",
    origin: "youtube",
    courseId: opts.courseId,
    createdAt: now,
    openedAt: now,
    pageCount: pages.length,
    lastPage: 1,
    wordCount: pages.reduce((s, p) => s + wordCount(p.text), 0),
    outline: timed ? [] : outlineFrom(pages),
    status: "ready",
    readPages: [],
    video: { youtubeId: opts.youtubeId, starts: timed ? starts : [], author: opts.author, timed },
  };
  return saveDoc(rec, pages);
}

export async function addPdf(file: File, courseId?: string, onProgress?: (done: number, total: number) => void): Promise<string> {
  if (file.size > MAX_PDF_BYTES) throw new Error(`“${file.name}” is larger than 200 MB. Split it into smaller PDFs.`);
  const buf = await file.arrayBuffer();
  const head = new Uint8Array(buf.slice(0, 5));
  if (String.fromCharCode(...head) !== "%PDF-") throw new Error(`“${file.name}” is not a PDF file.`);
  const id = uid();
  const now = Date.now();
  const rec: DocRecord = {
    id,
    catalog: await nextCatalog(),
    title: titleFromFile(file.name),
    kind: "pdf",
    origin: "file",
    courseId,
    createdAt: now,
    openedAt: now,
    pageCount: 0,
    lastPage: 1,
    wordCount: 0,
    outline: [],
    status: "processing",
    readPages: [],
  };
  await db.transaction("rw", db.docs, db.files, async () => {
    await db.docs.put(rec);
    await db.files.put({ docId: id, blob: new Blob([buf], { type: "application/pdf" }) });
  });
  try {
    const ex = await extractPdf(buf, onProgress);
    const title = ex.title && ex.title.length > 3 && !/^(untitled|microsoft word|document\d*|slide \d+)/i.test(ex.title) ? ex.title : rec.title;
    await saveDoc(
      {
        ...rec,
        title,
        pageCount: ex.pageCount,
        wordCount: ex.pages.reduce((s, p) => s + wordCount(p.text), 0),
        outline: ex.outline,
        status: "ready",
        visualMode: ex.scanned ? true : undefined,
        error: ex.scanned ? "This PDF looks scanned: it has almost no text layer. Offline tools need text; with a Claude key, Visual mode reads the page images." : undefined,
      },
      ex.pages,
    );
  } catch (err) {
    await db.docs.update(id, { status: "error", error: err instanceof Error ? err.message : "Could not read this PDF." });
    throw err;
  }
  return id;
}

export async function addFile(file: File, courseId?: string, onProgress?: (done: number, total: number) => void): Promise<string> {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return addPdf(file, courseId, onProgress);
  if (/^text\/|\/json$|\/markdown$/.test(file.type) || /\.(txt|md|markdown|csv|tex|rtf|srt|vtt)$/i.test(file.name)) {
    let text = await file.text();
    if (/\.(srt|vtt)$/i.test(file.name)) {
      // Subtitle files: drop cue numbers and timestamps, keep the words.
      text = text
        .replace(/^WEBVTT.*$/m, "")
        .replace(/^\d+\s*$/gm, "")
        .replace(/^\d{2}:\d{2}[:.,\d\s\->]+$/gm, "")
        .replace(/\n{2,}/g, "\n");
    }
    return addText({ title: titleFromFile(file.name), text, origin: "file", courseId });
  }
  throw new Error(`Folio can't read “${file.name}”. Use a PDF, a text or Markdown file, or paste the text.`);
}

/** Put the sample guide in the library once, on first run. */
export async function ensureSample(): Promise<void> {
  const seeded = await db.kv.get("sampleSeeded");
  if (seeded) return;
  await db.kv.put({ key: "sampleSeeded", value: true });
  if ((await db.docs.count()) > 0) return;
  await addText({ title: SAMPLE_TITLE, text: SAMPLE_PAGES.join("\n\n"), origin: "sample", sample: true });
}

export async function addSampleAgain(): Promise<string> {
  return addText({ title: SAMPLE_TITLE, text: SAMPLE_PAGES.join("\n\n"), origin: "sample", sample: true });
}
