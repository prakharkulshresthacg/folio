import { useSyncExternalStore } from "react";

export type ModelId = "claude-opus-5-5" | "claude-sonnet-5-5" | "claude-haiku-5-5" | "claude-fable-5-2";
export type Depth = "low" | "medium" | "high";
export type Theme = "matte" | "white";

export const MODELS: { id: ModelId; label: string; note: string }[] = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5", note: "Best balance of depth and cost. Recommended." },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", note: "Faster and cheaper, still strong." },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", note: "Fastest and cheapest. Good for cards and quizzes." },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2", note: "Most capable, highest cost." },
];

export const DEPTHS: { id: Depth; label: string; note: string }[] = [
  { id: "low", label: "Quick", note: "Fast answers, lighter reasoning." },
  { id: "medium", label: "Balanced", note: "The default." },
  { id: "high", label: "Deep", note: "Slower, more thorough. Use for hard material." },
];

export interface Settings {
  apiKey: string;
  /** TranscriptYT key (transcript-yt.com) for fetching YouTube transcripts. */
  transcriptKey: string;
  /** "auto" uses Claude when a key is present; "offline" never sends anything. */
  engine: "auto" | "offline";
  model: ModelId;
  depth: Depth;
  theme: Theme;
  /** FSRS target retention. */
  retention: number;
  newPerDay: number;
  focusMinutes: number;
  breakMinutes: number;
  longBreakMinutes: number;
  /** A long break after every this many focus blocks. */
  longBreakEvery: number;
  autoStartBreaks: boolean;
  autoStartFocus: boolean;
  dailyGoalMinutes: number;
  voice: string;
  speechRate: number;
  reduceMotion: boolean;
  /** Short synthesized sounds for XP, combos and level-ups. */
  sound: boolean;
  /** XP that counts a day toward the streak. */
  dailyXpGoal: number;
}

/** Optional key from a local, git-ignored .env.local (VITE_TRANSCRIPT_KEY). */
const LOCAL_TRANSCRIPT_KEY: string = (import.meta.env.VITE_TRANSCRIPT_KEY as string | undefined)?.trim() ?? "";

const DEFAULTS: Settings = {
  apiKey: "",
  transcriptKey: LOCAL_TRANSCRIPT_KEY,
  engine: "auto",
  model: "claude-opus-5-5",
  depth: "medium",
  theme: "matte",
  retention: 0.9,
  newPerDay: 20,
  focusMinutes: 25,
  breakMinutes: 5,
  longBreakMinutes: 15,
  longBreakEvery: 4,
  autoStartBreaks: true,
  autoStartFocus: false,
  dailyGoalMinutes: 45,
  voice: "",
  speechRate: 1,
  reduceMotion: false,
  sound: true,
  dailyXpGoal: 30,
};

const KEY = "folio.settings.v1";
let current: Settings = load();
const listeners = new Set<() => void>();

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<Settings>;
    const merged = { ...DEFAULTS, ...parsed };
    if (!MODELS.some((m) => m.id === merged.model)) merged.model = DEFAULTS.model;
    if (!merged.transcriptKey) merged.transcriptKey = LOCAL_TRANSCRIPT_KEY;
    return merged;
  } catch {
    return { ...DEFAULTS };
  }
}

export function getSettings(): Settings {
  return current;
}

export function setSettings(patch: Partial<Settings>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private mode or full storage: settings still apply for this session.
  }
  applyTheme();
  listeners.forEach((l) => l());
}

export function resetSettings(): void {
  current = { ...DEFAULTS };
  localStorage.removeItem(KEY);
  applyTheme();
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

export function claudeOn(s: Settings = current): boolean {
  return s.engine === "auto" && s.apiKey.trim().length > 20;
}

export function applyTheme(): void {
  const root = document.documentElement;
  root.dataset.theme = current.theme;
  root.dataset.motion = current.reduceMotion ? "reduce" : "full";
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute("content", current.theme === "white" ? "#f4f3ef" : "#0d0d0c");
}

// Keep tabs in step when settings change in another window.
window.addEventListener("storage", (e) => {
  if (e.key !== KEY) return;
  current = load();
  applyTheme();
  listeners.forEach((l) => l());
});
