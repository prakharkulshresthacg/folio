import { Bell, Pause, Play, RotateCcw, SkipForward, Volume2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "../components/ui";
import { fmtCatalog } from "../lib/db";
import { applyLengths, canNotify, fmtClock, leftMs, pause, reset, setFocus, setNoise, setVolume, skip, start, useFocus, type NoiseKind } from "../lib/focus";
import { useDocs, useReviews, useSessions } from "../lib/hooks";
import { openDoc } from "../lib/router";
import { setSettings, useSettings } from "../lib/settings";
import { fmtDuration, minutesOn, startOfDay } from "../lib/stats";

const PRESETS = [
  { label: "Classic 25/5", focus: 25, brk: 5, long: 15, every: 4 },
  { label: "Deep 50/10", focus: 50, brk: 10, long: 30, every: 3 },
  { label: "Sprint 15/3", focus: 15, brk: 3, long: 10, every: 4 },
  { label: "Flow 90/20", focus: 90, brk: 20, long: 30, every: 2 },
];

function MinField({ id, label, unit, value, min, max, onChange }: { id?: string; label: string; unit: string; value: number; min: number; max: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(draft));
    const v = Number.isFinite(n) && n > 0 ? Math.max(min, Math.min(max, n)) : value;
    setDraft(String(v));
    if (v !== value) {
      onChange(v);
      applyLengths();
    }
  };
  return (
    <label className="pomo-field">
      <span className="caps faint">{label}</span>
      <span className="cluster" style={{ gap: 6 }}>
        <input id={id} className="input mono" type="number" min={min} max={max} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} style={{ width: 72, minHeight: 32 }} />
        <span className="mono faint">{unit}</span>
      </span>
    </label>
  );
}

const NOISES: { id: NoiseKind; label: string }[] = [
  { id: "off", label: "Silence" },
  { id: "brown", label: "Brown noise" },
  { id: "pink", label: "Pink noise" },
  { id: "rain", label: "Rain" },
];

export default function Focus() {
  const f = useFocus();
  const settings = useSettings();
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");
  const sessions = useSessions(2);
  const reviews = useReviews(2);
  const [perm, setPerm] = useState(canNotify ? Notification.permission : "denied");
  const left = leftMs(f);
  const progress = f.lengthMs ? 1 - left / f.lengthMs : 0;
  const today = startOfDay();
  const minutesToday = minutesOn(today, reviews, sessions);
  const blocksToday = sessions.filter((s) => s.kind === "focus" && s.start >= today).length;
  const doc = docs.find((d) => d.id === f.docId);

  useEffect(() => {
    if (!f.running) {
      document.title = "Focus · Folio";
      return;
    }
    document.title = `${fmtClock(left)} ${f.phase === "focus" ? "Focus" : f.long ? "Long break" : "Break"} · Folio`;
  }, [left, f.running, f.phase]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.tagName === "BUTTON") return;
      if (e.key === " ") {
        e.preventDefault();
        if (f.running) pause();
        else start();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [f.running]);

  const preset = PRESETS.find((p) => p.focus === settings.focusMinutes && p.brk === settings.breakMinutes && p.long === settings.longBreakMinutes && p.every === settings.longBreakEvery);
  const every = Math.max(1, settings.longBreakEvery);
  const inCycle = f.rounds % every;

  return (
    <div className="focus-view">
      <section className="focus-main" aria-labelledby="focus-h">
        <h1 id="focus-h" className="sr-only">
          Focus timer
        </h1>
        <p className="caps focus-phase">
          <span className={`phase-dot ${f.phase}`} aria-hidden="true" />
          {f.phase === "focus" ? "Focus" : f.long ? "Long break" : "Short break"}
          <span className="mono faint">· block {f.rounds + (f.phase === "focus" ? 1 : 0)}</span>
        </p>
        <ol className="pomo-dots" aria-label={`${inCycle} of ${every} blocks done before the long break`}>
          {Array.from({ length: every }, (_, i) => (
            <li key={i} className={i < inCycle || (f.phase === "break" && f.long) ? "done" : i === inCycle && f.phase === "focus" ? "now" : ""} />
          ))}
          <span className="mono faint">long break</span>
        </ol>
        <p className="focus-clock mono" role="timer" aria-live="off" aria-label={`${fmtClock(left)} left`}>
          {fmtClock(left)}
        </p>
        <div className="meter focus-meter" aria-hidden="true">
          <i style={{ width: `${Math.min(100, progress * 100)}%` }} />
        </div>
        <div className="cluster focus-controls">
          {f.running ? (
            <button className="btn primary" onClick={pause}>
              <Pause aria-hidden="true" />
              Pause
            </button>
          ) : (
            <button className="btn primary" onClick={start}>
              <Play aria-hidden="true" />
              {left < f.lengthMs ? "Resume" : f.phase === "focus" ? "Start focus" : "Start break"}
            </button>
          )}
          <button className="btn" onClick={reset} disabled={left === f.lengthMs && !f.running}>
            <RotateCcw aria-hidden="true" />
            Reset
          </button>
          <button className="btn ghost" onClick={skip}>
            <SkipForward aria-hidden="true" />
            {f.phase === "focus" ? "End block" : "Skip break"}
          </button>
        </div>
        <p className="mono faint">Space starts and pauses. The timer keeps running on other screens.</p>

        <label className="field focus-task">
          <span className="caps">Working on</span>
          <input className="input" value={f.task} onChange={(e) => setFocus({ task: e.target.value })} placeholder="One thing. e.g. Chapter 4, sections 4.1 to 4.3" />
        </label>
        <div className="cluster" style={{ gap: 8 }}>
          <label className="sr-only" htmlFor="focus-doc">
            Document
          </label>
          <select id="focus-doc" className="select" value={f.docId} onChange={(e) => setFocus({ docId: e.target.value })} style={{ maxWidth: 320 }}>
            <option value="">No document</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>
                {fmtCatalog(d.catalog)} · {d.title}
              </option>
            ))}
          </select>
          {doc && (
            <button className="btn small" onClick={() => openDoc(doc.id, "read", doc.lastPage || 1)}>
              Open at page {doc.lastPage || 1}
            </button>
          )}
        </div>
      </section>

      <aside className="focus-side stack loose">
        <section className="stack tight" aria-labelledby="fs-today">
          <h2 id="fs-today" className="caps rule-head">
            Today
          </h2>
          <dl className="readout">
            <div>
              <dt className="caps">Studied</dt>
              <dd>{fmtDuration(minutesToday)}</dd>
            </div>
            <div>
              <dt className="caps">Goal</dt>
              <dd>{fmtDuration(settings.dailyGoalMinutes)}</dd>
            </div>
            <div>
              <dt className="caps">Blocks</dt>
              <dd>{blocksToday}</dd>
            </div>
          </dl>
          <div className="meter" role="img" aria-label={`${Math.round((minutesToday / Math.max(1, settings.dailyGoalMinutes)) * 100)}% of today's goal`}>
            <i style={{ width: `${Math.min(100, (minutesToday / Math.max(1, settings.dailyGoalMinutes)) * 100)}%` }} />
          </div>
        </section>

        <section className="stack tight" aria-labelledby="fs-len">
          <h2 id="fs-len" className="caps rule-head">
            Pomodoro
          </h2>
          <div className="seg wrap" role="group" aria-label="Timer presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                aria-pressed={preset?.label === p.label}
                onClick={() => {
                  setSettings({ focusMinutes: p.focus, breakMinutes: p.brk, longBreakMinutes: p.long, longBreakEvery: p.every });
                  applyLengths();
                }}
              >
                {p.label}
              </button>
            ))}
            <button aria-pressed={!preset} onClick={() => document.getElementById("pomo-focus")?.focus()}>
              Custom
            </button>
          </div>
          <div className="pomo-grid">
            <MinField id="pomo-focus" label="Focus" unit="min" value={settings.focusMinutes} min={1} max={180} onChange={(v) => setSettings({ focusMinutes: v })} />
            <MinField label="Short break" unit="min" value={settings.breakMinutes} min={1} max={60} onChange={(v) => setSettings({ breakMinutes: v })} />
            <MinField label="Long break" unit="min" value={settings.longBreakMinutes} min={1} max={90} onChange={(v) => setSettings({ longBreakMinutes: v })} />
            <MinField label="Long break every" unit="blocks" value={settings.longBreakEvery} min={1} max={12} onChange={(v) => setSettings({ longBreakEvery: v })} />
          </div>
          <label className="check">
            <input type="checkbox" checked={settings.autoStartBreaks} onChange={(e) => setSettings({ autoStartBreaks: e.target.checked })} />
            Start breaks by themselves
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.autoStartFocus} onChange={(e) => setSettings({ autoStartFocus: e.target.checked })} />
            Start the next focus block by itself
          </label>
          <p className="faint small">
            Cycle: {settings.longBreakEvery} × ({settings.focusMinutes} focus + {settings.breakMinutes} break), then a {settings.longBreakMinutes} minute break. About{" "}
            {fmtDuration(settings.longBreakEvery * settings.focusMinutes + (settings.longBreakEvery - 1) * settings.breakMinutes + settings.longBreakMinutes)} per cycle.
          </p>
        </section>

        <section className="stack tight" aria-labelledby="fs-sound">
          <h2 id="fs-sound" className="caps rule-head">
            Sound
          </h2>
          <div className="seg wrap" role="group" aria-label="Background sound">
            {NOISES.map((n) => (
              <button key={n.id} aria-pressed={f.noise === n.id} onClick={() => setNoise(n.id)}>
                {n.label}
              </button>
            ))}
          </div>
          <label className="cluster" style={{ gap: 10 }}>
            <Volume2 aria-hidden="true" className="faint" />
            <span className="sr-only">Volume</span>
            <input type="range" min={0} max={1} step={0.05} value={f.volume} onChange={(e) => setVolume(Number(e.target.value))} className="range" />
          </label>
          <p className="faint small">Generated on your device. Brown noise is the deepest; rain is the brightest.</p>
        </section>

        {canNotify && perm !== "granted" && (
          <button
            className="btn small"
            style={{ justifySelf: "start" }}
            onClick={async () => {
              const p = await Notification.requestPermission();
              setPerm(p);
              if (p !== "granted") toast("Notifications are blocked for this site. A chime still plays when time is up.");
            }}
            disabled={perm === "denied"}
          >
            <Bell aria-hidden="true" />
            {perm === "denied" ? "Notifications blocked" : "Notify me when time is up"}
          </button>
        )}
      </aside>
    </div>
  );
}
