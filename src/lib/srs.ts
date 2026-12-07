import { FSRS, Rating, State, createEmptyCard, generatorParameters, type Card as FCard, type Grade } from "ts-fsrs";
import type { Card } from "./db";

export { Rating, State };
export type { Grade };

export type MemoryClass = "new" | "learning" | "review" | "shaky" | "mastered";

/** Code colours of the state strip, in strip order. */
export const MEMORY_ORDER: MemoryClass[] = ["new", "learning", "review", "shaky", "mastered"];
export const MEMORY_LABEL: Record<MemoryClass, string> = {
  new: "New",
  learning: "Learning",
  review: "Reviewing",
  shaky: "Shaky",
  mastered: "Mastered",
};

let scheduler: FSRS | null = null;
let schedulerKey = "";

export function getScheduler(retention = 0.9): FSRS {
  const key = String(retention);
  if (!scheduler || key !== schedulerKey) {
    scheduler = new FSRS(generatorParameters({ request_retention: retention, enable_fuzz: true, maximum_interval: 3650 }));
    schedulerKey = key;
  }
  return scheduler;
}

type MemoryFields = Pick<Card, "due" | "state" | "stability" | "difficulty" | "scheduled_days" | "learning_steps" | "reps" | "lapses" | "last_review">;

function toF(card: MemoryFields): FCard {
  return {
    due: new Date(card.due),
    stability: card.stability,
    difficulty: card.difficulty,
    scheduled_days: card.scheduled_days,
    learning_steps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    state: card.state as State,
    last_review: card.last_review ? new Date(card.last_review) : undefined,
  };
}

function fromF(c: FCard): MemoryFields {
  return {
    due: c.due.getTime(),
    stability: c.stability,
    difficulty: c.difficulty,
    scheduled_days: c.scheduled_days,
    learning_steps: c.learning_steps,
    reps: c.reps,
    lapses: c.lapses,
    state: c.state,
    last_review: c.last_review ? c.last_review.getTime() : undefined,
  };
}

export function emptyMemory(now = Date.now()): MemoryFields {
  return fromF(createEmptyCard(new Date(now)));
}

export function review(card: Card, grade: Grade, now = Date.now(), retention = 0.9): MemoryFields {
  const rec = getScheduler(retention).next(toF(card), new Date(now), grade);
  return fromF(rec.card);
}

export function previewIntervals(card: Card, now = Date.now(), retention = 0.9): Record<Grade, string> {
  const pv = getScheduler(retention).repeat(toF(card), new Date(now));
  const out = {} as Record<Grade, string>;
  for (const g of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy] as Grade[]) {
    out[g] = formatInterval(pv[g].card.due.getTime() - now);
  }
  return out;
}

export function formatInterval(ms: number): string {
  const min = ms / 60000;
  if (min < 1) return "<1m";
  if (min < 60) return `${Math.round(min)}m`;
  const h = min / 60;
  if (h < 24) return `${Math.round(h)}h`;
  const d = h / 24;
  if (d < 30) return `${Math.round(d)}d`;
  const mo = d / 30.4;
  if (mo < 12) return `${mo < 10 ? mo.toFixed(1).replace(/\.0$/, "") : Math.round(mo)}mo`;
  return `${(d / 365).toFixed(1).replace(/\.0$/, "")}y`;
}

/** Probability of recalling the card at `at` (0 for new cards). */
export function recallAt(card: Card, at = Date.now(), retention = 0.9): number {
  if (card.state === State.New) return 0;
  try {
    const r = getScheduler(retention).retrievability(toF(card), new Date(at));
    return Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 0;
  } catch {
    return 0;
  }
}

export function memoryClass(card: Card, now = Date.now()): MemoryClass {
  if (card.state === State.New) return "new";
  if (card.state === State.Relearning || card.lapses >= 3) return "shaky";
  if (card.state === State.Learning) return "learning";
  const r = recallAt(card, now);
  if (r < 0.7) return "shaky";
  return card.stability >= 21 ? "mastered" : "review";
}

export function isDue(card: Card, now = Date.now()): boolean {
  return !card.suspended && card.state !== State.New && card.due <= now;
}

/** Cards to study now: due reviews first (most overdue), then new cards up to the daily limit. */
export function buildQueue(cards: Card[], newToday: number, newLimit: number, now = Date.now()): Card[] {
  const due = cards.filter((c) => isDue(c, now)).sort((a, b) => a.due - b.due);
  const fresh = cards
    .filter((c) => !c.suspended && c.state === State.New)
    .sort((a, b) => a.createdAt - b.createdAt || a.num - b.num)
    .slice(0, Math.max(0, newLimit - newToday));
  return [...due, ...fresh];
}

/** Count of cards falling due on each of the next `days` days (index 0 = today, includes overdue). */
export function dueForecast(cards: Card[], days = 14, now = Date.now()): number[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const out = new Array(days).fill(0);
  for (const c of cards) {
    if (c.suspended || c.state === State.New) continue;
    const d = Math.floor((c.due - start.getTime()) / 86400000);
    out[Math.max(0, Math.min(days - 1, d))] += d < days ? 1 : 0;
  }
  return out;
}
