import { toAIError, transcribePhoto } from "./engine/claude";
import { claudeOn } from "./settings";

/** Reading photos of notes: Claude when a key is set, Tesseract on this device otherwise. */

export interface Photo {
  id: string;
  name: string;
  /** Downscaled JPEG, ready for either reader. */
  blob: Blob;
  url: string;
}

export const OCR_LANGS: { id: string; label: string }[] = [
  { id: "eng", label: "English" },
  { id: "hin", label: "Hindi" },
  { id: "eng+hin", label: "English + Hindi" },
  { id: "spa", label: "Spanish" },
  { id: "fra", label: "French" },
  { id: "deu", label: "German" },
];

const MAX_EDGE = 2000;

/** Shrink a phone photo to at most 2000 px on its long edge, as JPEG. */
export async function preparePhoto(file: File): Promise<Photo> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  if (!bmp) throw new Error(`${file.name} is not an image Folio can open.`);
  const scale = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * scale);
  const h = Math.round(bmp.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const blob = await new Promise<Blob>((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error("Could not read the photo."))), "image/jpeg", 0.88));
  return { id: crypto.randomUUID(), name: file.name, blob, url: URL.createObjectURL(blob) };
}

async function base64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(s);
}

type TesseractWorker = Awaited<ReturnType<typeof import("tesseract.js")["createWorker"]>>;
let worker: { lang: string; w: Promise<TesseractWorker> } | null = null;
let progressCb: ((p: number, status: string) => void) | null = null;

async function tesseract(lang: string): Promise<TesseractWorker> {
  if (worker?.lang === lang) return worker.w;
  if (worker) void worker.w.then((w) => w.terminate());
  const { createWorker } = await import("tesseract.js");
  const w = createWorker(lang, 1, {
    logger: (m: { status: string; progress: number }) => progressCb?.(m.progress, m.status),
  });
  worker = { lang, w };
  return w;
}

export interface ReadResult {
  text: string;
  engine: "claude" | "offline";
  note?: string;
}

/**
 * Read one photo. onProgress reports 0–1 for the offline reader; Claude
 * reports nothing until it answers.
 */
export async function readPhoto(photo: Photo, lang: string, onProgress?: (p: number, status: string) => void, signal?: AbortSignal): Promise<ReadResult> {
  let note: string | undefined;
  if (claudeOn()) {
    try {
      const text = await transcribePhoto({ mediaType: "image/jpeg", data: await base64(photo.blob) }, { signal });
      return { text: text.trim(), engine: "claude" };
    } catch (e) {
      const err = toAIError(e);
      if (err.kind === "aborted") throw err;
      note = `${err.message} Read on this device instead.`;
    }
  }
  progressCb = onProgress ?? null;
  try {
    const w = await tesseract(lang);
    const { data } = await w.recognize(photo.blob);
    return { text: tidy(data.text), engine: "offline", note };
  } catch {
    throw new Error("The offline reader could not start. It downloads about 10 MB the first time, so check your connection once, then it works offline.");
  } finally {
    progressCb = null;
  }
}

/** Join lines Tesseract broke mid-sentence; keep real paragraph breaks. */
function tidy(raw: string): string {
  return raw
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/([^\n.!?:;])\n(?=[a-z(])/g, "$1 ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
