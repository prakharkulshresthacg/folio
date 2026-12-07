import type { Card, DocRecord, Exam, ReviewRecord, StudySession } from "./db";
import { MEMORY_ORDER, memoryClass, recallAt, isDue, type MemoryClass } from "./srs";
import { State } from "ts-fsrs";

export const DAY = 86_400_000;

export function startOfDay(t = Date.now()): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function daysUntil(date: number, now = Date.now()): number {
  return Math.round((startOfDay(date) - startOfDay(now)) / DAY);
}

export type MemoryCounts = Record<MemoryClass, number>;

export function memoryCounts(cards: Card[], now = Date.now()): MemoryCounts {
  const out: MemoryCounts = { new: 0, learning: 0, review: 0, shaky: 0, mastered: 0 };
  for (const c of cards) if (!c.suspended) out[memoryClass(c, now)]++;
  return out;
}

export function totalOf(c: MemoryCounts): number {
  return MEMORY_ORDER.reduce((s, k) => s + c[k], 0);
}

/** Average probability of recall now, new cards counting as zero. */
export function meanRecall(cards: Card[], now = Date.now()): number {
  const live = cards.filter((c) => !c.suspended);
  if (!live.length) return 0;
  return live.reduce((s, c) => s + recallAt(c, now), 0) / live.length;
}

export interface PagePoint {
  page: number;
  cards: number;
  /** 0..1, drawn as spoke length. */
  recall: number;
  read: boolean;
  due: number;
}

/**
 * One point per page for the study print. Pages with cards draw their mean recall;
 * pages read but not yet carded draw a short stub; unread pages a trace.
 */
export function pagePoints(doc: DocRecord, cards: Card[], now = Date.now()): PagePoint[] {
  const byPage = new Map<number, Card[]>();
  for (const c of cards) {
    if (c.suspended || !c.page) continue;
    const list = byPage.get(c.page) ?? [];
    list.push(c);
    byPage.set(c.page, list);
  }
  const read = new Set(doc.readPages ?? []);
  const out: PagePoint[] = [];
  for (let n = 1; n <= Math.max(1, doc.pageCount); n++) {
    const list = byPage.get(n) ?? [];
    const r = list.length ? list.reduce((s, c) => s + recallAt(c, now), 0) / list.length : 0;
    out.push({
      page: n,
      cards: list.length,
      recall: list.length ? Math.max(0.08, r) : read.has(n) ? 0.06 : 0.025,
      read: read.has(n),
      due: list.filter((c) => isDue(c, now)).length,
    });
  }
  return out;
}

export interface Readiness {
  /** 0..1 */
  score: number;
  counts: MemoryCounts;
  cards: number;
  daysLeft: number;
}

export function examReadiness(exam: Exam, cards: Card[], now = Date.now()): Readiness {
  const mine = cards.filter((c) => c.docId && exam.docIds.includes(c.docId) && !c.suspended);
  // Readiness is recall projected to exam morning: what you would remember if you stopped now.
  const at = Math.max(now, exam.date + 9 * 3_600_000);
  const score = mine.length ? mine.reduce((s, c) => s + recallAt(c, at), 0) / mine.length : 0;
  return { score, counts: memoryCounts(mine, now), cards: mine.length, daysLeft: daysUntil(exam.date, now) };
}

export function reviewedToday(reviews: ReviewRecord[], now = Date.now()): number {
  const s = startOfDay(now);
  return reviews.filter((r) => r.at >= s).length;
}

export function newIntroducedToday(reviews: ReviewRecord[], now = Date.now()): number {
  const s = startOfDay(now);
  return reviews.filter((r) => r.at >= s && r.state === State.New).length;
}

/** Days in a row (ending today or yesterday) with any review or study session. */
export function streak(reviews: ReviewRecord[], sessions: StudySession[], now = Date.now()): number {
  const days = new Set<number>();
  for (const r of reviews) days.add(startOfDay(r.at));
  for (const s of sessions) days.add(startOfDay(s.start));
  let d = startOfDay(now);
  if (!days.has(d)) d -= DAY;
  let n = 0;
  while (days.has(d)) {
    n++;
    d -= DAY;
  }
  return n;
}

export function minutesOn(day: number, reviews: ReviewRecord[], sessions: StudySession[]): number {
  const end = day + DAY;
  const sessionMin = sessions.filter((s) => s.start >= day && s.start < end).reduce((a, s) => a + s.minutes, 0);
  // Reviews inside a focus session are already counted by the session.
  const inFocus = (t: number) => sessions.some((s) => s.kind === "focus" && t >= s.start && t <= s.end);
  const reviewMin = reviews.filter((r) => r.at >= day && r.at < end && !inFocus(r.at)).reduce((a, r) => a + Math.min(r.ms, 120_000), 0) / 60_000;
  return Math.round(sessionMin + reviewMin);
}

/** Reviews per day for the last `days` days, oldest first. */
export function dailyCounts(reviews: ReviewRecord[], days: number, now = Date.now()): { day: number; count: number }[] {
  const start = startOfDay(now) - (days - 1) * DAY;
  const counts = new Array(days).fill(0);
  for (const r of reviews) {
    const i = Math.floor((startOfDay(r.at) - start) / DAY);
    if (i >= 0 && i < days) counts[i]++;
  }
  return counts.map((count, i) => ({ day: start + i * DAY, count }));
}

/** Share of reviews (not first sight) answered Good or Easy, last 30 days. */
export function retentionRate(reviews: ReviewRecord[], now = Date.now()): number | null {
  const since = now - 30 * DAY;
  const graded = reviews.filter((r) => r.at >= since && r.state !== State.New);
  if (graded.length < 5) return null;
  return graded.filter((r) => r.rating >= 3).length / graded.length;
}

export function fmtDuration(min: number): string {
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60);
  const m = Math.round(min % 60);
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function fmtDate(t: number, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }): string {
  return new Date(t).toLocaleDateString(undefined, opts);
}

export function fmtAgo(t: number, now = Date.now()): string {
  const d = daysUntil(now, t);
  if (d <= 0) {
    const min = Math.round((now - t) / 60_000);
    if (min < 1) return "just now";
    if (min < 60) return `${min} min ago`;
    return `${Math.round(min / 60)} h ago`;
  }
  if (d === 1) return "yesterday";
  if (d < 7) return `${d} days ago`;
  return fmtDate(t, { day: "numeric", month: "short" });
}

export function pct(x: number): string {
  return `${Math.round(x * 100)}%`;
}
