import { Download, Eye, EyeOff, KeyRound, RotateCcw, Trash2, Upload } from "lucide-react";
import { transcriptUsage } from "../lib/youtube";
import { refreshGame } from "../lib/game";
import { useEffect, useRef, useState } from "react";
import { Note, confirmAction, download, errorText, toast } from "../components/ui";
import { exportBackup, importBackup, wipeEverything } from "../lib/db";
import { testKey, toAIError } from "../lib/engine";
import { addSampleAgain } from "../lib/ingest";
import { openDoc } from "../lib/router";
import { DEPTHS, MODELS, claudeOn, resetSettings, setSettings, useSettings } from "../lib/settings";
import { canSpeak, onVoicesChanged, speak, voices } from "../lib/speech";

export default function Settings() {
  const s = useSettings();
  const [show, setShow] = useState(false);
  const [draft, setDraft] = useState(s.apiKey);
  const [test, setTest] = useState<{ state: "idle" | "busy" | "ok" | "fail"; text?: string }>({ state: "idle" });
  const [usage, setUsage] = useState<{ used: number; quota: number } | null>(null);
  const [, force] = useState(0);
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    navigator.storage?.estimate?.().then((e) => e.usage !== undefined && e.quota && setUsage({ used: e.usage, quota: e.quota }));
  }, []);
  useEffect(() => onVoicesChanged(() => force((x) => x + 1)), []);

  const saveKey = () => {
    setSettings({ apiKey: draft.trim() });
    setTest({ state: "idle" });
    toast(draft.trim() ? "Key saved in this browser." : "Key removed.");
  };

  const runTest = async () => {
    const key = draft.trim();
    if (!key) return;
    setTest({ state: "busy" });
    try {
      const name = await testKey(key, s.model);
      setSettings({ apiKey: key });
      setTest({ state: "ok", text: `Connected. ${name} is ready.` });
    } catch (e) {
      setTest({ state: "fail", text: toAIError(e).message });
    }
  };

  const mb = (n: number) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(0.1, n / 1e6).toFixed(1)} MB`);
  const on = claudeOn(s);

  return (
    <div className="stack loose settings">
      <header className="view-head">
        <div>
          <h1 className="title">Settings</h1>
        <p className="muted measure">Everything you add stays in this browser. Nothing is uploaded unless you turn on Claude, and then only the pages a request needs go straight to Anthropic.</p>
        </div>
      </header>

      <TranscriptKey />

      <section className="set-group" aria-labelledby="s-ai">
        <h2 id="s-ai" className="caps rule-head">
          AI engine
          <span className="aside mono">{on ? "Claude on" : "Offline"}</span>
        </h2>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Engine</span>
            <span className="muted small">The offline engine runs every feature on your device, free. Claude writes deeper breakdowns, better questions, grades written answers properly and reads figures in PDFs.</span>
          </div>
          <div className="seg" role="group" aria-label="Engine">
            <button aria-pressed={s.engine === "auto"} onClick={() => setSettings({ engine: "auto" })}>
              Claude when a key is set
            </button>
            <button aria-pressed={s.engine === "offline"} onClick={() => setSettings({ engine: "offline" })}>
              Always offline
            </button>
          </div>
        </div>

        <div className="set-row">
          <div className="set-label">
            <label className="set-name" htmlFor="api-key">
              Claude API key
            </label>
            <span className="muted small">
              Create one in the Anthropic Console (console.anthropic.com → API keys). It is stored only in this browser's local storage and sent only to api.anthropic.com. Usage is billed to your Anthropic account.
            </span>
          </div>
          <div className="stack tight">
            <div className="cluster key-field">
              <input
                id="api-key"
                className="input mono"
                type={show ? "text" : "password"}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="sk-ant-…"
                autoComplete="off"
                spellCheck={false}
              />
              <button className="icon-btn" onClick={() => setShow((x) => !x)} aria-label={show ? "Hide key" : "Show key"}>
                {show ? <EyeOff /> : <Eye />}
              </button>
            </div>
            <div className="cluster">
              <button className="btn small primary" onClick={runTest} disabled={!draft.trim() || test.state === "busy"}>
                <KeyRound aria-hidden="true" />
                {test.state === "busy" ? "Testing…" : "Save and test"}
              </button>
              {draft !== s.apiKey && (
                <button className="btn small" onClick={saveKey}>
                  Save without testing
                </button>
              )}
              {s.apiKey && (
                <button
                  className="btn small ghost"
                  onClick={() => {
                    setDraft("");
                    setSettings({ apiKey: "" });
                    setTest({ state: "idle" });
                  }}
                >
                  Remove key
                </button>
              )}
            </div>
            {test.state === "ok" && <p className="ok-text mono small">{test.text}</p>}
            {test.state === "fail" && <Note kind="error">{test.text}</Note>}
          </div>
        </div>

        <div className="set-row">
          <div className="set-label">
            <label className="set-name" htmlFor="model">
              Model
            </label>
            <span className="muted small">{MODELS.find((m) => m.id === s.model)?.note}</span>
          </div>
          <select id="model" className="select" value={s.model} onChange={(e) => setSettings({ model: e.target.value as typeof s.model })}>
            {MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Thinking depth</span>
            <span className="muted small">{DEPTHS.find((d) => d.id === s.depth)?.note}</span>
          </div>
          <div className="seg" role="group" aria-label="Thinking depth">
            {DEPTHS.map((d) => (
              <button key={d.id} aria-pressed={s.depth === d.id} onClick={() => setSettings({ depth: d.id })}>
                {d.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="set-group" aria-labelledby="s-study">
        <h2 id="s-study" className="caps rule-head">
          Study
        </h2>
        <div className="set-row">
          <div className="set-label">
            <label className="set-name" htmlFor="ret">
              Target recall
            </label>
            <span className="muted small">
              How likely you should be to remember a card when it comes back. Higher means more reviews. 90% suits most courses; raise it in the last week before an exam.
            </span>
          </div>
          <div className="cluster">
            <input id="ret" className="range" type="range" min={0.8} max={0.97} step={0.01} value={s.retention} onChange={(e) => setSettings({ retention: Number(e.target.value) })} />
            <span className="mono">{Math.round(s.retention * 100)}%</span>
          </div>
        </div>
        <Num label="New cards per day" note="Cards seen for the first time each day. Every new card adds about ten reviews over the next month." value={s.newPerDay} min={0} max={500} onChange={(v) => setSettings({ newPerDay: v })} />
        <Num label="Daily XP goal" unit="XP" note="XP that keeps your streak alive. 30 XP is about ten flashcards. Keep it small enough to hit on a bad day." value={s.dailyXpGoal} min={5} max={1000} onChange={(v) => {
          setSettings({ dailyXpGoal: v });
          refreshGame();
        }} />
        <Num label="Daily goal" unit="min" note="Shown on Today, Focus and Progress, and used to flag heavy days in the Planner." value={s.dailyGoalMinutes} min={5} max={600} onChange={(v) => setSettings({ dailyGoalMinutes: v })} />
        <Num label="Focus block" unit="min" note="Length of one Focus timer block." value={s.focusMinutes} min={1} max={180} onChange={(v) => setSettings({ focusMinutes: v })} />
        <Num label="Short break" unit="min" note="Length of the break after each block." value={s.breakMinutes} min={1} max={60} onChange={(v) => setSettings({ breakMinutes: v })} />
        <Num label="Long break" unit="min" note="Length of the long break that ends a cycle." value={s.longBreakMinutes} min={1} max={90} onChange={(v) => setSettings({ longBreakMinutes: v })} />
        <Num label="Long break every" unit="blocks" note="How many focus blocks come before a long break." value={s.longBreakEvery} min={1} max={12} onChange={(v) => setSettings({ longBreakEvery: v })} />
      </section>

      <section className="set-group" aria-labelledby="s-look">
        <h2 id="s-look" className="caps rule-head">
          Display and sound
        </h2>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Theme</span>
            <span className="muted small">Matte black for long evenings, white sleeve for daylight and printing.</span>
          </div>
          <div className="seg" role="group" aria-label="Theme">
            <button aria-pressed={s.theme === "matte"} onClick={() => setSettings({ theme: "matte" })}>
              Matte black
            </button>
            <button aria-pressed={s.theme === "white"} onClick={() => setSettings({ theme: "white" })}>
              White sleeve
            </button>
          </div>
        </div>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Sound effects</span>
            <span className="muted small">Short clicks for XP and combos, a chord for goals and level-ups. Also toggled with the speaker in the top bar.</span>
          </div>
          <label className="check">
            <input type="checkbox" checked={s.sound} onChange={(e) => setSettings({ sound: e.target.checked })} />
            Play sounds
          </label>
        </div>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Reduce motion</span>
            <span className="muted small">Turns off the study print draw-in and other movement. Folio also follows your system setting.</span>
          </div>
          <label className="check">
            <input type="checkbox" checked={s.reduceMotion} onChange={(e) => setSettings({ reduceMotion: e.target.checked })} />
            Reduce motion
          </label>
        </div>
        {canSpeak && (
          <div className="set-row">
            <div className="set-label">
              <label className="set-name" htmlFor="voice">
                Reading voice
              </label>
              <span className="muted small">Used by Listen and audio overviews. Voices come from your device.</span>
            </div>
            <div className="cluster">
              <select id="voice" className="select" value={s.voice} onChange={(e) => setSettings({ voice: e.target.value })} style={{ maxWidth: 260 }}>
                <option value="">Device default</option>
                {voices().map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
              <button
                className="btn small"
                onClick={() => speak("This is how Folio will read your material aloud.", { voice: voices().find((v) => v.voiceURI === s.voice), rate: s.speechRate })}
              >
                Test
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="set-group" aria-labelledby="s-data">
        <h2 id="s-data" className="caps rule-head">
          Your data
          {usage && (
            <span className="aside mono">
              {mb(usage.used)} used of {mb(usage.quota)}
            </span>
          )}
        </h2>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Backup</span>
            <span className="muted small">One file with every document, card, review, note and quiz. Restore it on another computer or browser. Your API key is not included.</span>
          </div>
          <div className="cluster">
            <button
              className="btn small"
              onClick={async () => {
                try {
                  const blob = await exportBackup();
                  download(`folio-backup-${new Date().toISOString().slice(0, 10)}.json`, blob);
                } catch (e) {
                  toast(errorText(e), { kind: "error" });
                }
              }}
            >
              <Download aria-hidden="true" />
              Download backup
            </button>
            <button className="btn small" onClick={() => file.current?.click()}>
              <Upload aria-hidden="true" />
              Restore
            </button>
            <input
              ref={file}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (!(await confirmAction("Restore this backup?", "It replaces everything currently in Folio on this browser.", "Restore"))) return;
                try {
                  const n = await importBackup(f);
                  toast(`Restored ${n} document${n === 1 ? "" : "s"}.`);
                } catch (err) {
                  toast(`That file could not be restored: ${errorText(err)}`, { kind: "error" });
                }
              }}
            />
          </div>
        </div>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Sample document</span>
            <span className="muted small">Adds the short study-science reading again, to try features on.</span>
          </div>
          <button
            className="btn small"
            onClick={async () => {
              const id = await addSampleAgain();
              openDoc(id, "breakdown");
            }}
          >
            Add sample
          </button>
        </div>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Reset settings</span>
            <span className="muted small">Engine, model, theme and study settings go back to their defaults. Your documents and cards are not touched.</span>
          </div>
          <button
            className="btn small"
            onClick={async () => {
              if (await confirmAction("Reset all settings?", "Engine, model, theme and study settings go back to their defaults. The API key is removed too.", "Reset")) {
                resetSettings();
                setDraft("");
              }
            }}
          >
            <RotateCcw aria-hidden="true" />
            Reset settings
          </button>
        </div>
        <div className="set-row">
          <div className="set-label">
            <span className="set-name">Erase everything</span>
            <span className="muted small">Deletes every document, card, review and note from this browser. This cannot be undone. Download a backup first.</span>
          </div>
          <button
            className="btn small danger"
            onClick={async () => {
              if (await confirmAction("Erase everything?", "Every document, card, review history, note, quiz and exam in Folio on this browser is deleted permanently.", "Erase everything")) {
                await wipeEverything();
                location.hash = "#/today";
                location.reload();
              }
            }}
          >
            <Trash2 aria-hidden="true" />
            Erase everything
          </button>
        </div>
      </section>

      <section className="set-group" aria-labelledby="s-keys">
        <h2 id="s-keys" className="caps rule-head">
          Keyboard
        </h2>
        <dl className="shortcuts">
          {[
            ["Ctrl K", "Search everything, run any command"],
            ["Space", "Review: show answer · Focus: start and pause"],
            ["1 2 3 4", "Review: Again, Hard, Good, Easy · Quiz: pick an option"],
            ["Z", "Review: undo the last grade"],
            ["E / P", "Review: edit / pause the card"],
            ["T / F", "Quiz: true or false"],
            ["Enter", "Quiz: next question"],
          ].map(([k, d]) => (
            <div key={k}>
              <dt>
                <kbd className="keys">{k}</kbd>
              </dt>
              <dd>{d}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}

function Num({ label, note, value, min, max, unit, onChange }: { label: string; note: string; value: number; min: number; max: number; unit?: string; onChange: (v: number) => void }) {
  const id = `num-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return (
    <div className="set-row">
      <div className="set-label">
        <label className="set-name" htmlFor={id}>
          {label}
        </label>
        <span className="muted small">{note}</span>
      </div>
      <div className="cluster" style={{ gap: 8 }}>
        <input
          id={id}
          className="input mono"
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v)) onChange(Math.max(min, Math.min(max, Math.round(v))));
          }}
          style={{ width: 96 }}
        />
        {unit && <span className="mono faint">{unit}</span>}
      </div>
    </div>
  );
}

/** TranscriptYT key: fills YouTube transcripts in automatically. */
function TranscriptKey() {
  const s = useSettings();
  const [draft, setDraft] = useState(s.transcriptKey);
  const [show, setShow] = useState(false);
  const [test, setTest] = useState<{ state: "idle" | "busy" | "ok" | "fail"; text?: string }>({ state: "idle" });
  const save = async () => {
    const key = draft.trim();
    setTest({ state: "busy" });
    try {
      const u = await transcriptUsage(key);
      setSettings({ transcriptKey: key });
      setTest({ state: "ok", text: `Key works${u.plan ? ` · ${u.plan.toLowerCase()} plan` : ""} · ${u.credits} credits left. Each transcript costs 1.` });
    } catch (e) {
      setTest({ state: "fail", text: errorText(e) });
    }
  };
  return (
    <section className="set-group" aria-labelledby="s-yt">
      <h2 id="s-yt" className="caps rule-head">
        YouTube transcripts
        <span className="aside mono">{s.transcriptKey ? "Automatic" : "Paste by hand"}</span>
      </h2>
      <div className="set-row">
        <div className="set-label">
          <label className="set-name" htmlFor="yt-key">
            TranscriptYT key
          </label>
          <span className="muted small">
            With a key from transcript-yt.com (Dashboard → API keys), pasting a YouTube link fills in its transcript by itself. The key stays in this browser and is sent only to transcript-yt.com. Each video costs 1 credit; Folio never asks for paid AI transcription.
          </span>
        </div>
        <div className="stack tight">
          <div className="cluster key-field">
            <input
              id="yt-key"
              className="input mono"
              type={show ? "text" : "password"}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="ts_live_…"
              autoComplete="off"
              spellCheck={false}
            />
            <button className="icon-btn" onClick={() => setShow((x) => !x)} aria-label={show ? "Hide key" : "Show key"}>
              {show ? <EyeOff /> : <Eye />}
            </button>
          </div>
          <div className="cluster">
            <button className="btn small primary" onClick={save} disabled={!draft.trim() || test.state === "busy"}>
              <KeyRound aria-hidden="true" />
              {test.state === "busy" ? "Testing…" : "Save and test"}
            </button>
            {s.transcriptKey && (
              <button
                className="btn small ghost"
                onClick={() => {
                  setDraft("");
                  setSettings({ transcriptKey: "" });
                  setTest({ state: "idle" });
                }}
              >
                Remove key
              </button>
            )}
          </div>
          {test.state === "ok" && <p className="ok-text mono small">{test.text}</p>}
          {test.state === "fail" && <Note kind="error">{test.text}</Note>}
        </div>
      </div>
    </section>
  );
}
