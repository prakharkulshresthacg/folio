import type { Attempt, Card, DocRecord, Exam } from "./db";
import { dueForecast } from "./srs";
import { DAY, daysUntil, startOfDay } from "./stats";

export type TaskKind = "review" | "read" | "cards" | "quiz" | "exam" | "rest";

export interface PlanTask {
  id: string;
  kind: TaskKind;
  label: string;
  minutes: number;
  docId?: string;
  examId?: string;
  from?: number;
  to?: number;
  done?: boolean;
}

export interface PlanDay {
  day: number;
  tasks: PlanTask[];
  minutes: number;
  examsToday: Exam[];
}

const MIN_PER_PAGE = { pdf: 2.5, text: 2 };
const MIN_PER_CARD = 0.2;

export function buildPlan(opts: {
  exams: Exam[];
  docs: DocRecord[];
  cards: Card[];
  attempts: Attempt[];
  now?: number;
  horizon?: number;
}): PlanDay[] {
  const now = opts.now ?? Date.now();
  const today = startOfDay(now);
  const upcoming = opts.exams.filter((e) => daysUntil(e.date, now) >= 0).sort((a, b) => a.date - b.date);
  const lastExam = upcoming.length ? daysUntil(upcoming[upcoming.length - 1].date, now) : 0;
  const horizon = Math.max(opts.horizon ?? 7, Math.min(lastExam + 1, 60));
  const days: PlanDay[] = Array.from({ length: horizon }, (_, i) => ({ day: today + i * DAY, tasks: [], minutes: 0, examsToday: [] }));
  const docById = new Map(opts.docs.map((d) => [d.id, d]));
  const forecast = dueForecast(opts.cards, horizon, now);
  const add = (i: number, t: Omit<PlanTask, "id">) => {
    if (i < 0 || i >= days.length) return;
    const key = `${t.kind}:${t.docId ?? ""}:${t.examId ?? ""}:${t.from ?? ""}`;
    if (days[i].tasks.some((x) => x.id === key)) return;
    days[i].tasks.push({ ...t, id: key });
  };

  // Spaced repetition first: the forecast already knows what each day owes.
  forecast.forEach((n, i) => {
    if (n > 0) add(i, { kind: "review", label: `Review ${n} due card${n === 1 ? "" : "s"}`, minutes: Math.max(2, Math.ceil(n * MIN_PER_CARD)) });
  });

  const planned = new Set<string>();
  for (const exam of upcoming) {
    const D = daysUntil(exam.date, now);
    days[D]?.examsToday.push(exam);
    const studyDays = Math.max(1, D);
    const readWindow = Math.max(1, Math.floor(studyDays * 0.6));
    for (const docId of exam.docIds) {
      const doc = docById.get(docId);
      if (!doc || planned.has(docId)) continue;
      planned.add(docId);
      const read = new Set(doc.readPages ?? []);
      const unread: number[] = [];
      for (let p = 1; p <= doc.pageCount; p++) if (!read.has(p)) unread.push(p);
      const perDay = Math.max(1, Math.ceil(unread.length / readWindow));
      let lastReadDay = 0;
      for (let k = 0, day = 0; k < unread.length; k += perDay, day++) {
        const chunk = unread.slice(k, k + perDay);
        const from = chunk[0];
        const to = chunk[chunk.length - 1];
        add(day, {
          kind: "read",
          docId,
          from,
          to,
          label: `Read ${doc.title}, ${from === to ? `page ${from}` : `pages ${from}–${to}`}`,
          minutes: Math.ceil(chunk.length * MIN_PER_PAGE[doc.kind]),
        });
        lastReadDay = day;
      }
      const docCards = opts.cards.filter((c) => c.docId === docId).length;
      if (docCards < Math.min(10, doc.pageCount * 2)) {
        add(Math.min(lastReadDay, studyDays - 1), { kind: "cards", docId, label: `Make flashcards for ${doc.title}`, minutes: 5 });
      }
      for (let d = lastReadDay + 1; d < D - 1; d += 3) {
        add(d, { kind: "quiz", docId, label: `Practice quiz on ${doc.title}`, minutes: 10 });
      }
    }
    if (D >= 2) add(D >= 3 ? D - 2 : D - 1, { kind: "exam", examId: exam.id, label: `Timed practice exam for ${exam.title}`, minutes: 40 });
    if (D >= 1) add(D - 1, { kind: "rest", examId: exam.id, label: `Light review for ${exam.title}, then sleep early`, minutes: 20 });
  }

  // Mark today's tasks that are already done.
  const todayAttempts = opts.attempts.filter((a) => a.at >= today);
  for (const t of days[0]?.tasks ?? []) {
    if (t.kind === "read" && t.docId) {
      const read = new Set(docById.get(t.docId)?.readPages ?? []);
      t.done = !!t.from && !!t.to && Array.from({ length: t.to - t.from + 1 }, (_, i) => t.from! + i).every((p) => read.has(p));
    } else if (t.kind === "quiz") t.done = todayAttempts.some((a) => a.docId === t.docId && a.mode === "quiz");
    else if (t.kind === "exam") t.done = todayAttempts.some((a) => a.mode === "exam");
  }
  for (const d of days) d.minutes = d.tasks.reduce((s, t) => s + (t.done ? 0 : t.minutes), 0);
  return days;
}
