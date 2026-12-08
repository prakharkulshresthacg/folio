import { useSyncExternalStore } from "react";
import { getSettings } from "./settings";

/**
 * The reward loop. Every study action earns XP into a daily ledger kept on
 * this device. XP fills levels; meeting the small daily goal keeps a streak.
 * The streak forgives one missed day a week, so one bad day never wipes it.
 */

export type XpReason = "card" | "quiz" | "focus" | "cluster" | "code" | "read" | "lesson";

interface Ledger {
  /** XP earned per local day, keyed YYYY-MM-DD. */
  days: Record<string, number>;
  total: number;
  best: number;
}

const KEY = "folio.game.v1";
let ledger: Ledger = load();
const listeners = new Set<() => void>();

function load(): Ledger {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { days: {}, total: 0, best: 0, ...(JSON.parse(raw) as Partial<Ledger>) };
  } catch {
    // Unreadable storage starts a fresh ledger.
  }
  return { days: {}, total: 0, best: 0 };
}

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(ledger));
  } catch {
    // Full or private storage: XP still counts for this session.
  }
}

export function dayKey(t = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// ---------- Levels ----------

/** Total XP needed to reach a level. L1 = 0, L2 = 100, L3 = 300, L4 = 600 … */
export function xpForLevel(level: number): number {
  return 50 * (level - 1) * level;
}

export function levelOf(xp: number): { level: number; into: number; span: number } {
  let level = 1;
  while (xp >= xpForLevel(level + 1)) level++;
  const base = xpForLevel(level);
  return { level, into: xp - base, span: xpForLevel(level + 1) - base };
}

/** Level names: a catalogue clerk's career, so they stay in Folio's world. */
const RANKS = ["Intern", "Filer", "Clerk", "Indexer", "Cataloguer", "Archivist", "Curator", "Keeper", "Librarian", "Folio Master"];
export function rankOf(level: number): string {
  return RANKS[Math.min(RANKS.length - 1, Math.floor((level - 1) / 2))];
}

// ---------- Streak ----------

export interface StreakInfo {
  days: number;
  /** True when today's goal is met. */
  today: boolean;
  /** True when a rest day was forgiven inside the current run. */
  restUsed: boolean;
}

export function streakOf(l: Ledger = ledger, goal = getSettings().dailyXpGoal, now = Date.now()): StreakInfo {
  const met = (t: number) => (l.days[dayKey(t)] ?? 0) >= goal;
  const today = met(now);
  let days = 0;
  let lastRest = -99;
  let restUsed = false;
  // Walk back from today; today only counts once it is met.
  for (let i = today ? 0 : 1; i < 3650; i++) {
    const t = now - i * 86_400_000;
    if (met(t)) {
      days++;
      continue;
    }
    // One forgiven gap per 7 days, and only between two met days.
    if (i - lastRest >= 7 && met(t - 86_400_000)) {
      lastRest = i;
      restUsed = true;
      continue;
    }
    break;
  }
  return { days, today, restUsed };
}

// ---------- Store ----------

export interface GameState {
  total: number;
  todayXp: number;
  goal: number;
  level: number;
  into: number;
  span: number;
  streak: StreakInfo;
  /** XP per day for the last 14 days, oldest first. */
  recent: number[];
}

let snapshot: GameState = compute();

function compute(): GameState {
  const goal = getSettings().dailyXpGoal;
  const now = Date.now();
  const lv = levelOf(ledger.total);
  const recent = Array.from({ length: 14 }, (_, i) => ledger.days[dayKey(now - (13 - i) * 86_400_000)] ?? 0);
  return { total: ledger.total, todayXp: ledger.days[dayKey(now)] ?? 0, goal, ...lv, streak: streakOf(ledger, goal, now), recent };
}

function emit() {
  snapshot = compute();
  listeners.forEach((l) => l());
}

export function useGame(): GameState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
}

// ---------- Feedback events (floats and stamps) ----------

export interface Float {
  id: number;
  x: number;
  y: number;
  text: string;
  tone: "plain" | "hot" | "fire";
}

export interface Stamp {
  id: number;
  kind: "level" | "goal" | "streak" | "session";
  big: string;
  line: string;
}

type FxListener = (e: { float?: Float; stamp?: Stamp }) => void;
const fx = new Set<FxListener>();
let fxId = 0;

export function onFx(l: FxListener): () => void {
  fx.add(l);
  return () => fx.delete(l);
}

export function stamp(kind: Stamp["kind"], big: string, line: string): void {
  const s: Stamp = { id: ++fxId, kind, big, line };
  fx.forEach((l) => l({ stamp: s }));
  if (kind === "level" || kind === "streak") sfx.level();
  else sfx.goal();
}

/**
 * Add XP. `from` places the floating "+n" beside what earned it; without it
 * the number rises from the top bar meter.
 */
export function award(xp: number, _reason: XpReason, from?: Element | null, opts: { combo?: number; quiet?: boolean } = {}): void {
  if (xp <= 0) return;
  const before = snapshot;
  const k = dayKey();
  ledger = { ...ledger, total: ledger.total + xp, days: { ...ledger.days, [k]: (ledger.days[k] ?? 0) + xp } };
  emit();
  const after = snapshot;
  if (after.streak.days > ledger.best) ledger.best = after.streak.days;
  persist();

  const r = (from ?? document.querySelector("[data-xp-anchor]"))?.getBoundingClientRect();
  if (r) {
    const combo = opts.combo ?? 0;
    const f: Float = {
      id: ++fxId,
      x: r.left + r.width / 2,
      y: r.top,
      text: combo >= 3 ? `+${xp} ×${combo}` : `+${xp}`,
      tone: combo >= 8 ? "fire" : combo >= 3 ? "hot" : "plain",
    };
    fx.forEach((l) => l({ float: f }));
  }
  if (!opts.quiet) sfx.tick(opts.combo ?? 0);

  if (after.level > before.level) {
    const promoted = rankOf(after.level) !== rankOf(before.level);
    stamp("level", `LV ${String(after.level).padStart(2, "0")}`, promoted ? `New rank · ${rankOf(after.level)}` : `Level up · ${after.span} XP to the next one`);
  } else if (!before.streak.today && after.streak.today) {
    const d = after.streak.days;
    if (d > 1 && (d % 7 === 0 || d === 3)) stamp("streak", `${d} DAYS`, "Streak kept. That is a habit now.");
    else stamp("goal", "GOAL MET", d > 1 ? `Day ${d} of your streak is safe.` : "Day 1 of your streak. Come back tomorrow for day 2.");
  }
}

/** Take back XP, for an undone action. */
export function revoke(xp: number): void {
  if (xp <= 0) return;
  const k = dayKey();
  ledger = { ...ledger, total: Math.max(0, ledger.total - xp), days: { ...ledger.days, [k]: Math.max(0, (ledger.days[k] ?? 0) - xp) } };
  persist();
  emit();
}

/** XP for one flashcard grade, with a small bonus for a running combo. */
export function cardXp(grade: 1 | 2 | 3 | 4, combo: number): number {
  const base = grade === 1 ? 1 : grade === 2 ? 2 : 3;
  return base + (grade >= 3 ? Math.min(5, Math.floor(combo / 3)) : 0);
}

// ---------- Sound ----------

let actx: AudioContext | null = null;
function ac(): AudioContext | null {
  if (!getSettings().sound) return null;
  try {
    actx ??= new AudioContext();
    if (actx.state === "suspended") void actx.resume();
    return actx;
  } catch {
    return null;
  }
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = "triangle", vol = 0.08) {
  const a = ac();
  if (!a) return;
  const t = a.currentTime + at;
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(a.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

/** Pentatonic steps so a rising combo always sounds musical. */
const STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
const hz = (semi: number) => 523.25 * 2 ** (semi / 12);

export const sfx = {
  tick(combo: number) {
    tone(hz(STEPS[Math.min(STEPS.length - 1, combo)]), 0, 0.16);
  },
  miss() {
    tone(196, 0, 0.18, "sine", 0.06);
  },
  goal() {
    [0, 4, 7, 12].forEach((s, i) => tone(hz(s), i * 0.07, 0.35, "triangle", 0.07));
  },
  level() {
    [0, 7, 12, 16, 19, 24].forEach((s, i) => tone(hz(s), i * 0.06, 0.5, "square", 0.035));
    tone(hz(24), 0.4, 0.9, "triangle", 0.06);
  },
};

// Keep tabs in step, and roll the day over at midnight.
window.addEventListener("storage", (e) => {
  if (e.key !== KEY) return;
  ledger = load();
  emit();
});
window.setInterval(() => {
  if (dayKey() !== dayKey(Date.now() - 60_000)) emit();
}, 60_000);

/** Re-read goal changes from Settings. */
export function refreshGame(): void {
  emit();
}

// Dev-only handle for trying the celebrations from the console.
if (import.meta.env.DEV) (window as unknown as { folioGame: unknown }).folioGame = { award, stamp };
