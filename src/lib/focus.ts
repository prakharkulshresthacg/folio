import { award } from "./game";
import { useSyncExternalStore } from "react";
import { db, uid } from "./db";
import { getSettings } from "./settings";

/**
 * The focus timer lives outside React so it keeps running while you move
 * between screens. It is built on an end timestamp, so a throttled background
 * tab still finishes on time.
 */

export type FocusPhase = "focus" | "break";
export type NoiseKind = "off" | "brown" | "pink" | "rain";

export interface FocusState {
  phase: FocusPhase;
  running: boolean;
  /** When running: the moment the phase ends. */
  endsAt: number;
  /** When paused: what was left. */
  leftMs: number;
  /** Total length of the current phase. */
  lengthMs: number;
  /** Focus blocks completed this sitting. */
  rounds: number;
  /** The current break is a long one. */
  long: boolean;
  task: string;
  docId: string;
  /** Start of the running focus block, for the saved session. */
  blockStart: number;
  /** Minutes already focused in this block before a pause. */
  bankedMs: number;
  noise: NoiseKind;
  volume: number;
}

const KEY = "folio.focus.v1";

function fresh(): FocusState {
  const s = getSettings();
  return {
    phase: "focus",
    running: false,
    endsAt: 0,
    leftMs: s.focusMinutes * 60_000,
    lengthMs: s.focusMinutes * 60_000,
    rounds: 0,
    long: false,
    task: "",
    docId: "",
    blockStart: 0,
    bankedMs: 0,
    noise: "off",
    volume: 0.35,
  };
}

function load(): FocusState {
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return fresh();
    // Noise never resumes by itself after a reload: browsers block autoplay.
    return { ...fresh(), ...(JSON.parse(raw) as Partial<FocusState>), noise: "off" };
  } catch {
    return fresh();
  }
}

let state = load();
const listeners = new Set<() => void>();

function emit(next: FocusState) {
  state = next;
  try {
    sessionStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full: timer still runs */
  }
  listeners.forEach((l) => l());
}

export function useFocus(): FocusState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function leftMs(s: FocusState = state, now = Date.now()): number {
  return s.running ? Math.max(0, s.endsAt - now) : s.leftMs;
}

export function fmtClock(ms: number): string {
  const total = Math.ceil(ms / 1000);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

export function setFocus(patch: Partial<FocusState>) {
  emit({ ...state, ...patch });
}

export function start() {
  if (state.running) return;
  const now = Date.now();
  emit({ ...state, running: true, endsAt: now + state.leftMs, blockStart: state.phase === "focus" ? now : state.blockStart });
  ensureTicker();
}

export function pause() {
  if (!state.running) return;
  const now = Date.now();
  emit({
    ...state,
    running: false,
    leftMs: Math.max(0, state.endsAt - now),
    bankedMs: state.phase === "focus" ? state.bankedMs + (now - state.blockStart) : state.bankedMs,
  });
}

/** Reset the current phase to full length; keeps rounds and task. */
export function reset() {
  const s = getSettings();
  const len = (state.phase === "focus" ? s.focusMinutes : state.long ? s.longBreakMinutes : s.breakMinutes) * 60_000;
  emit({ ...state, running: false, leftMs: len, lengthMs: len, bankedMs: 0, blockStart: 0 });
}

/** Choose new lengths; applies to the current phase if it has not started. */
export function applyLengths() {
  if (state.running || state.leftMs !== state.lengthMs) return;
  reset();
}

export function skip() {
  void finish(false);
}

async function finish(natural: boolean) {
  const s = getSettings();
  const now = Date.now();
  if (state.phase === "focus") {
    const focused = state.bankedMs + (state.running ? now - state.blockStart : 0);
    const minutes = Math.round(focused / 60_000);
    if (minutes >= 1) {
      await db.sessions.add({
        id: uid(),
        kind: "focus",
        start: now - focused,
        end: now,
        minutes,
        docId: state.docId || undefined,
      });
    }
    if (natural && minutes >= 1) award(Math.max(5, minutes), "focus");
    const rounds = state.rounds + (natural ? 1 : 0);
    const long = natural && rounds > 0 && rounds % Math.max(1, s.longBreakEvery) === 0;
    const breakMin = long ? s.longBreakMinutes : s.breakMinutes;
    const len = breakMin * 60_000;
    const run = natural && s.autoStartBreaks;
    if (natural) chime(2);
    emit({
      ...state,
      phase: "break",
      long,
      rounds,
      running: run,
      endsAt: now + len,
      leftMs: len,
      lengthMs: len,
      bankedMs: 0,
      blockStart: 0,
    });
    if (run) ensureTicker();
    if (natural) notify(long ? "Long break" : "Focus block done", `Take ${breakMin} minutes away from the screen.`);
  } else {
    const len = s.focusMinutes * 60_000;
    if (natural) {
      chime(1);
      notify("Break over", "Ready for the next block.");
    }
    const run = natural && s.autoStartFocus;
    emit({ ...state, phase: "focus", long: false, running: run, endsAt: run ? now + len : 0, leftMs: len, lengthMs: len, bankedMs: 0, blockStart: run ? now : 0 });
    if (run) ensureTicker();
  }
}

let ticker = 0;
function ensureTicker() {
  if (ticker) return;
  ticker = window.setInterval(() => {
    if (!state.running) {
      window.clearInterval(ticker);
      ticker = 0;
      return;
    }
    if (Date.now() >= state.endsAt) void finish(true);
    else {
      // A new object each tick so React sees the clock move.
      state = { ...state };
      listeners.forEach((l) => l());
    }
  }, 500);
}
if (state.running) ensureTicker();

/* ------------------------------------------------------------------ */
/* Sound                                                               */
/* ------------------------------------------------------------------ */

let ctx: AudioContext | null = null;
let noiseNode: AudioBufferSourceNode | null = null;
let noiseGain: GainNode | null = null;
let noiseExtra: AudioNode[] = [];

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext();
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function chime(times: number) {
  const a = audio();
  if (!a) return;
  for (let i = 0; i < times; i++) {
    const t = a.currentTime + i * 0.32;
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = "sine";
    o.frequency.value = i % 2 ? 660 : 880;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
    o.connect(g).connect(a.destination);
    o.start(t);
    o.stop(t + 1);
  }
}

function noiseBuffer(a: AudioContext, kind: Exclude<NoiseKind, "off">): AudioBuffer {
  const len = a.sampleRate * 4;
  const buf = a.createBuffer(1, len, a.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  let b0 = 0,
    b1 = 0,
    b2 = 0,
    b3 = 0,
    b4 = 0,
    b5 = 0,
    b6 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    if (kind === "brown") {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else {
      // Paul Kellet's pink filter; rain is pink noise shaped by a filter below.
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
  }
  return buf;
}

export function setNoise(kind: NoiseKind, volume = state.volume) {
  stopNoise();
  emit({ ...state, noise: kind, volume });
  if (kind === "off") return;
  const a = audio();
  if (!a) return;
  const src = a.createBufferSource();
  src.buffer = noiseBuffer(a, kind);
  src.loop = true;
  const g = a.createGain();
  g.gain.value = volume;
  let tail: AudioNode = src;
  if (kind === "rain") {
    const hp = a.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 400;
    const lp = a.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 6000;
    tail.connect(hp);
    hp.connect(lp);
    tail = lp;
    noiseExtra = [hp, lp];
  }
  tail.connect(g).connect(a.destination);
  src.start();
  noiseNode = src;
  noiseGain = g;
}

export function setVolume(v: number) {
  if (noiseGain) noiseGain.gain.value = v;
  emit({ ...state, volume: v });
}

function stopNoise() {
  try {
    noiseNode?.stop();
  } catch {
    /* already stopped */
  }
  noiseNode?.disconnect();
  noiseGain?.disconnect();
  noiseExtra.forEach((n) => n.disconnect());
  noiseNode = null;
  noiseGain = null;
  noiseExtra = [];
}

/* ------------------------------------------------------------------ */
/* Notifications                                                       */
/* ------------------------------------------------------------------ */

export const canNotify = typeof window !== "undefined" && "Notification" in window;

function notify(title: string, body: string) {
  if (!canNotify || Notification.permission !== "granted" || document.visibilityState === "visible") return;
  try {
    new Notification(title, { body, tag: "folio-focus", silent: true });
  } catch {
    /* some browsers only allow notifications from a service worker */
  }
}
