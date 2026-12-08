/*
 * YouTube videos as study documents.
 * The video plays through YouTube's official embedded player. The transcript
 * comes from the student: copied from YouTube's own "Show transcript" panel,
 * or a subtitle file (.srt / .vtt). Folio reads the timestamps so every
 * chunk of the transcript links back to that moment in the video.
 */

export interface Segment {
  /** Start, in seconds. */
  t: number;
  text: string;
}

/** The 11-character video id from any common YouTube link, or a bare id. */
export function parseYouTubeId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  try {
    const u = new URL(s.startsWith("http") ? s : `https://${s}`);
    const host = u.hostname.replace(/^www\.|^m\.|^music\./, "");
    if (host === "youtu.be") return valid(u.pathname.slice(1).split("/")[0]);
    if (host === "youtube.com" || host === "youtube-nocookie.com") {
      if (u.searchParams.get("v")) return valid(u.searchParams.get("v")!);
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/);
      if (m) return m[1];
    }
  } catch {
    /* not a URL */
  }
  return null;
}
const valid = (id: string) => (/^[\w-]{11}$/.test(id) ? id : null);

/** Start time from a link's t= or start= parameter, in seconds. */
export function startFromLink(input: string): number {
  try {
    const u = new URL(input.trim().startsWith("http") ? input.trim() : `https://${input.trim()}`);
    const t = u.searchParams.get("t") ?? u.searchParams.get("start");
    if (!t) return 0;
    if (/^\d+$/.test(t)) return Number(t);
    const m = t.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
    return m ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
  } catch {
    return 0;
  }
}

export function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

const clock = (s: string) => {
  const parts = s.split(":").map(Number);
  return parts.reduce((a, n) => a * 60 + n, 0);
};

/**
 * Reads a transcript in any of the forms students will have:
 * - copied from YouTube's transcript panel: "0:00" lines followed by text
 *   (newer layouts add a "3 seconds" accessibility line, which is skipped);
 * - SRT or WebVTT subtitles;
 * - lines that start with a timestamp, "[1:02] text" or "1:02 text";
 * - plain text with no times at all.
 */
export function parseTranscript(raw: string): { segments: Segment[]; timed: boolean } {
  const text = raw.replace(/\r/g, "").replace(/^﻿/, "");
  const lines = text.split("\n").map((l) => l.trim());

  // SRT / VTT: "00:01:02,500 --> 00:01:05,000"
  if (lines.some((l) => /-->/.test(l))) {
    const segs: Segment[] = [];
    let cur: Segment | null = null;
    for (const l of lines) {
      const m = l.match(/^(?:(\d+):)?(\d{1,2}):(\d{2})[.,]\d{1,3}\s*-->/);
      if (m) {
        cur = { t: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), text: "" };
        segs.push(cur);
      } else if (cur && l && !/^\d+$/.test(l) && !/^WEBVTT|^NOTE|^Kind:|^Language:/.test(l)) {
        cur.text += (cur.text ? " " : "") + l.replace(/<[^>]+>/g, "");
      } else if (!l) cur = null;
    }
    return { segments: dedupe(segs.filter((s) => s.text)), timed: true };
  }

  const TIME = /^(\d{1,2}:)?\d{1,2}:\d{2}$/;
  const SPOKEN = /^(\d+\s+hours?,?\s*)?(\d+\s+minutes?,?\s*)?(\d+\s+seconds?)?$/i;
  // Panel copy: time on its own line.
  if (lines.filter((l) => TIME.test(l)).length >= 2) {
    const segs: Segment[] = [];
    for (const l of lines) {
      if (!l) continue;
      if (TIME.test(l)) segs.push({ t: clock(l), text: "" });
      else if (SPOKEN.test(l) && /\d/.test(l)) continue;
      else if (segs.length) segs[segs.length - 1].text += (segs[segs.length - 1].text ? " " : "") + l;
    }
    return { segments: segs.filter((s) => s.text), timed: true };
  }
  // Time at the start of each line.
  const inline = lines.map((l) => l.match(/^\[?((?:\d{1,2}:)?\d{1,2}:\d{2})\]?\s+(.+)$/));
  if (inline.filter(Boolean).length >= 2) {
    const segs: Segment[] = [];
    lines.forEach((l, i) => {
      const m = inline[i];
      if (m) segs.push({ t: clock(m[1]), text: m[2] });
      else if (l && segs.length) segs[segs.length - 1].text += " " + l;
    });
    return { segments: segs, timed: true };
  }
  const body = text.trim();
  return { segments: body ? [{ t: 0, text: body }] : [], timed: false };
}

/** Auto-generated captions repeat the previous line; drop the overlap. */
function dedupe(segs: Segment[]): Segment[] {
  const out: Segment[] = [];
  for (const s of segs) {
    const prev = out[out.length - 1];
    if (prev && (s.text === prev.text || prev.text.endsWith(s.text))) continue;
    if (prev && s.text.startsWith(prev.text)) {
      prev.text = s.text;
      continue;
    }
    out.push({ ...s });
  }
  return out;
}

/**
 * Groups segments into "pages" of about 350 words or 4 minutes, starting new
 * paragraphs at natural pauses. Returns each page's start time.
 */
export function videoPages(segs: Segment[]): { pages: { text: string; headings: string[] }[]; starts: number[] } {
  const pages: { text: string; headings: string[] }[] = [];
  const starts: number[] = [];
  let buf: string[] = [];
  let para: string[] = [];
  let words = 0;
  let start = 0;
  const flushPara = () => {
    if (para.length) buf.push(para.join(" ").replace(/\s+/g, " ").trim());
    para = [];
  };
  const flush = () => {
    flushPara();
    if (!buf.length) return;
    pages.push({ text: buf.join("\n\n"), headings: [] });
    starts.push(start);
    buf = [];
    words = 0;
  };
  segs.forEach((s, i) => {
    if (!buf.length && !para.length) start = s.t;
    para.push(s.text);
    words += s.text.split(/\s+/).length;
    const next = segs[i + 1];
    const paraWords = para.join(" ").split(/\s+/).length;
    if (paraWords > 70 && /[.!?]["”']?$/.test(s.text)) flushPara();
    if (words >= 350 || (next && next.t - start >= 240 && words > 120)) flush();
  });
  flush();
  return { pages, starts };
}

/** Title and channel from YouTube's public oEmbed endpoint; null if the browser blocks it. */
export async function fetchVideoInfo(id: string): Promise<{ title: string; author: string } | null> {
  try {
    const r = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}&format=json`);
    if (!r.ok) return null;
    const j = (await r.json()) as { title?: string; author_name?: string };
    return j.title ? { title: j.title, author: j.author_name ?? "" } : null;
  } catch {
    return null;
  }
}

/**
 * Fetch a transcript through TranscriptYT (transcript-yt.com) with the
 * student's own key. Captions only: never triggers paid AI transcription.
 * Returns "[m:ss] text" lines that parseTranscript reads as timed.
 */
export async function fetchTranscript(id: string, key: string, signal?: AbortSignal): Promise<{ text: string; title?: string; author?: string; language?: string; auto?: boolean }> {
  const q = new URLSearchParams({ url: id, mode: "captions", paragraphs: "true", chunkSize: "320" });
  let r: Response;
  try {
    r = await fetch(`https://transcript-yt.com/v1/transcript?${q}`, { headers: { Authorization: `Bearer ${key.trim()}` }, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new Error("Could not reach the transcript service. Check your connection, or paste the transcript by hand.");
  }
  const body = (await r.json().catch(() => null)) as {
    error?: { code?: string; message?: string } | string;
    segments?: { start: number; text: string }[];
    text?: string;
    title?: string;
    author?: string;
    language?: string;
    autoGenerated?: boolean;
  } | null;
  if (!r.ok || !body || body.error) {
    const err = typeof body?.error === "object" ? body.error : undefined;
    const code = err?.code ?? "";
    if (r.status === 401) throw new Error("The transcript key was refused. Check it in Settings → YouTube transcripts.");
    if (r.status === 402 || /CREDIT|QUOTA/.test(code)) throw new Error("Your TranscriptYT credits have run out. Top up on transcript-yt.com, or paste the transcript by hand.");
    if (r.status === 429) throw new Error("Too many requests to the transcript service. Wait a minute and try again.");
    if (code === "VIDEO_UNAVAILABLE") throw new Error("That video is private, deleted, or blocked in your region.");
    if (code === "NO_CAPTIONS" || r.status === 404) throw new Error("This video has no captions to fetch. Paste notes by hand instead.");
    if (r.status === 503) throw new Error("The transcript service is briefly blocked by YouTube. Try again in a minute.");
    throw new Error(err?.message ?? `The transcript service answered ${r.status}.`);
  }
  const segs = body.segments ?? [];
  const text = segs.length ? segs.map((s) => `[${fmtTime(s.start)}] ${s.text.replace(/\s+/g, " ").trim()}`).join(String.fromCharCode(10)) : (body.text ?? "");
  return { text, title: body.title, author: body.author, language: body.language, auto: body.autoGenerated };
}

/** Check a TranscriptYT key without spending a credit. */
export async function transcriptUsage(key: string): Promise<{ plan: string; credits: number }> {
  const r = await fetch("https://transcript-yt.com/v1/usage", { headers: { Authorization: `Bearer ${key.trim()}` } });
  const j = (await r.json().catch(() => null)) as { plan?: string; credits_remaining?: number } | null;
  if (r.status === 401) throw new Error("TranscriptYT refused this key. Check you copied all of it.");
  if (!r.ok || !j) throw new Error(`TranscriptYT answered ${r.status}. Try again in a minute.`);
  return { plan: j.plan ?? "", credits: j.credits_remaining ?? 0 };
}

export const embedUrl = (id: string, start = 0, autoplay = false) =>
  `https://www.youtube-nocookie.com/embed/${id}?enablejsapi=1&rel=0&modestbranding=1&playsinline=1${start ? `&start=${Math.floor(start)}` : ""}${autoplay ? "&autoplay=1" : ""}&origin=${encodeURIComponent(location.origin)}`;

export const thumbUrl = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

/** Seek an embedded player (enablejsapi=1) without reloading it. */
export function seekPlayer(frame: HTMLIFrameElement | null, sec: number, play = true) {
  const w = frame?.contentWindow;
  if (!w) return;
  const send = (func: string, args: unknown[] = []) => w.postMessage(JSON.stringify({ event: "command", func, args }), "*");
  send("seekTo", [Math.floor(sec), true]);
  if (play) send("playVideo");
}
