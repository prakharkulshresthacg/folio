import * as pdfjs from "pdfjs-dist";
import type { PDFDocumentProxy, PDFPageProxy, TextItem } from "pdfjs-dist/types/src/display/api";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { normalizeText } from "./text";
import type { OutlineItem } from "./db";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export interface ExtractedPage {
  n: number;
  text: string;
  headings: string[];
}

export interface Extracted {
  pageCount: number;
  pages: ExtractedPage[];
  outline: OutlineItem[];
  title?: string;
  /** True when the PDF has almost no extractable text (scanned images). */
  scanned: boolean;
}

interface Line {
  text: string;
  size: number;
  y: number;
}

const isTextItem = (x: unknown): x is TextItem => typeof (x as TextItem).str === "string";

async function pageLines(page: PDFPageProxy): Promise<Line[]> {
  const tc = await page.getTextContent();
  const lines: Line[] = [];
  let cur: { parts: string[]; size: number; y: number; lastX: number } | null = null;
  for (const raw of tc.items) {
    if (!isTextItem(raw)) continue;
    const it = raw;
    const size = Math.round(Math.hypot(it.transform[2], it.transform[3]) * 10) / 10 || it.height;
    const x = it.transform[4];
    const y = it.transform[5];
    if (!cur || Math.abs(y - cur.y) > Math.max(2, size * 0.45)) {
      if (cur) lines.push({ text: cur.parts.join(""), size: cur.size, y: cur.y });
      cur = { parts: [], size, y, lastX: x };
    }
    const needsSpace = cur.parts.length > 0 && !/\s$/.test(cur.parts[cur.parts.length - 1]) && !/^\s/.test(it.str) && x - cur.lastX > size * 0.15;
    cur.parts.push((needsSpace ? " " : "") + it.str);
    cur.size = Math.max(cur.size, it.str.trim() ? size : 0);
    cur.lastX = x + (it.width ?? 0);
    if (it.hasEOL) {
      lines.push({ text: cur.parts.join(""), size: cur.size, y: cur.y });
      cur = null;
    }
  }
  if (cur) lines.push({ text: cur.parts.join(""), size: cur.size, y: cur.y });
  return lines.map((l) => ({ ...l, text: l.text.replace(/\s+/g, " ").trim() })).filter((l) => l.text);
}

function bodySize(all: Line[][]): number {
  const weight = new Map<number, number>();
  for (const lines of all) for (const l of lines) weight.set(l.size, (weight.get(l.size) ?? 0) + l.text.length);
  let best = 10;
  let bestW = -1;
  for (const [s, w] of weight) if (w > bestW) (best = s), (bestW = w);
  return best;
}

async function resolveOutline(pdf: PDFDocumentProxy): Promise<OutlineItem[]> {
  const outline = await pdf.getOutline().catch(() => null);
  if (!outline?.length) return [];
  const out: OutlineItem[] = [];
  const walk = async (items: typeof outline, level: number) => {
    for (const item of items) {
      let page = 0;
      try {
        const dest = typeof item.dest === "string" ? await pdf.getDestination(item.dest) : item.dest;
        if (Array.isArray(dest) && dest[0]) {
          const ref = dest[0];
          page = typeof ref === "number" ? ref + 1 : (await pdf.getPageIndex(ref)) + 1;
        }
      } catch {
        page = 0;
      }
      if (item.title?.trim() && page > 0) out.push({ title: item.title.trim(), page, level });
      if (item.items?.length && level < 3) await walk(item.items, level + 1);
    }
  };
  await walk(outline, 1);
  return out;
}

export async function openPdf(data: ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  // pdf.js transfers the buffer to its worker; give it a copy so callers keep theirs.
  return pdfjs.getDocument({ data: bytes.slice() }).promise;
}

export async function extractPdf(
  data: ArrayBuffer,
  onProgress?: (done: number, total: number) => void,
): Promise<Extracted> {
  const pdf = await openPdf(data);
  try {
    const total = pdf.numPages;
    const allLines: Line[][] = [];
    for (let n = 1; n <= total; n++) {
      const page = await pdf.getPage(n);
      allLines.push(await pageLines(page));
      page.cleanup();
      if (n % 4 === 0 || n === total) {
        onProgress?.(n, total);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
    const body = bodySize(allLines);
    const detected: OutlineItem[] = [];
    const pages: ExtractedPage[] = allLines.map((lines, i) => {
      const headings: string[] = [];
      const textLines: string[] = [];
      for (const l of lines) {
        const isHeading =
          l.size >= body * 1.18 && l.text.length >= 3 && l.text.length < 90 && /[A-Za-z]{3}/.test(l.text) && !/^[\d\s.,]+$/.test(l.text);
        if (isHeading) {
          headings.push(l.text);
          detected.push({ title: l.text, page: i + 1, level: l.size >= body * 1.5 ? 1 : 2 });
          textLines.push("\n" + l.text + "\n");
        } else textLines.push(l.text);
      }
      return { n: i + 1, text: normalizeText(textLines.join("\n")), headings };
    });
    let outline = await resolveOutline(pdf);
    if (!outline.length) {
      // Collapse runs of the same heading (running headers) and keep the document readable.
      const seen = new Map<string, number>();
      for (const d of detected) seen.set(d.title.toLowerCase(), (seen.get(d.title.toLowerCase()) ?? 0) + 1);
      outline = detected.filter((d) => (seen.get(d.title.toLowerCase()) ?? 0) <= Math.max(2, total * 0.2)).slice(0, 120);
    }
    const meta = await pdf.getMetadata().catch(() => null);
    const info = meta?.info as { Title?: string } | undefined;
    const chars = pages.reduce((s, p) => s + p.text.length, 0);
    return {
      pageCount: total,
      pages,
      outline,
      title: info?.Title?.trim() || undefined,
      scanned: chars < Math.max(80, total * 40),
    };
  } finally {
    await pdf.loadingTask.destroy();
  }
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

const cache = new Map<string, Promise<PDFDocumentProxy>>();

/** Load (and keep a few) documents for on-screen rendering. */
export function loadForView(docId: string, getBytes: () => Promise<ArrayBuffer>): Promise<PDFDocumentProxy> {
  let p = cache.get(docId);
  if (!p) {
    p = getBytes().then(openPdf);
    cache.set(docId, p);
    p.catch(() => cache.delete(docId));
    if (cache.size > 3) {
      const [oldest] = cache.keys();
      if (oldest !== docId) {
        cache.get(oldest)?.then((d) => d.loadingTask.destroy()).catch(() => undefined);
        cache.delete(oldest);
      }
    }
  }
  return p;
}

export function forgetView(docId: string): void {
  const p = cache.get(docId);
  if (p) {
    p.then((d) => d.loadingTask.destroy()).catch(() => undefined);
    cache.delete(docId);
  }
}

export interface RenderedPage {
  cancel: () => void;
  done: Promise<void>;
}

export function renderPage(
  pdf: PDFDocumentProxy,
  n: number,
  canvas: HTMLCanvasElement,
  textLayer: HTMLDivElement,
  cssWidth: number,
): RenderedPage {
  let cancelled = false;
  let task: { cancel: () => void } | null = null;
  let tl: pdfjs.TextLayer | null = null;
  const done = (async () => {
    const page = await pdf.getPage(n);
    if (cancelled) return;
    const base = page.getViewport({ scale: 1 });
    const scale = cssWidth / base.width;
    const viewport = page.getViewport({ scale });
    const ratio = Math.min(window.devicePixelRatio || 1, 2.5);
    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    const renderTask = page.render({
      canvas,
      viewport,
      transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
    });
    task = renderTask;
    await renderTask.promise;
    if (cancelled) return;
    const holder = textLayer.parentElement;
    holder?.style.setProperty("--total-scale-factor", String(scale));
    holder?.style.setProperty("--scale-factor", String(scale));
    holder?.style.setProperty("--scale-round-x", "1px");
    holder?.style.setProperty("--scale-round-y", "1px");
    textLayer.replaceChildren();
    tl = new pdfjs.TextLayer({ textContentSource: page.streamTextContent(), container: textLayer, viewport });
    await tl.render();
  })().catch((err: unknown) => {
    if (err instanceof pdfjs.RenderingCancelledException || cancelled) return;
    throw err;
  });
  return {
    cancel: () => {
      cancelled = true;
      task?.cancel();
      tl?.cancel();
    },
    done,
  };
}

/** Render a small thumbnail of page 1 into a data URL (used for library covers). */
export async function thumbnail(data: ArrayBuffer, width = 220): Promise<string | undefined> {
  try {
    const pdf = await openPdf(data);
    const page = await pdf.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);
    await page.render({ canvas, viewport }).promise;
    const url = canvas.toDataURL("image/webp", 0.7);
    await pdf.loadingTask.destroy();
    return url;
  } catch {
    return undefined;
  }
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}
