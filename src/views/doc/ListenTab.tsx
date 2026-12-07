import { useLiveQuery } from "dexie-react-hooks";
import { Pause, Play, RotateCcw, Sparkles, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EngineTag, Note, Working, errorText } from "../../components/ui";
import { db, type Engine } from "../../lib/db";
import { podcast, type PageRange, type PodcastLine } from "../../lib/engine";
import { setSettings, useSettings } from "../../lib/settings";
import { canSpeak, hostVoices, onVoicesChanged, speak, stopSpeaking, voices } from "../../lib/speech";
import { RangePicker, type ToolProps } from "./shared";

interface Saved {
  lines: PodcastLine[];
  engine: Engine;
  createdAt: number;
  range: PageRange;
}

export default function ListenTab({ doc, engineDoc }: ToolProps) {
  const key = `podcast:${doc.id}`;
  const saved = useLiveQuery(async () => ((await db.kv.get(key))?.value as Saved | undefined) ?? null, [key]);
  const settings = useSettings();
  const [range, setRange] = useState<PageRange>({ from: 1, to: doc.pageCount });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [line, setLine] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [, force] = useState(0);
  const playRef = useRef({ on: false, i: 0 });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => onVoicesChanged(() => force((x) => x + 1)), []);
  useEffect(
    () => () => {
      playRef.current.on = false;
      stopSpeaking();
    },
    [],
  );

  const generate = async () => {
    if (!engineDoc) return;
    stop();
    setBusy(true);
    setErr("");
    abort.current = new AbortController();
    try {
      const r = await podcast(engineDoc, range, { onStatus: setStatus, signal: abort.current.signal });
      await db.kv.put({ key, value: { lines: r.value, engine: r.engine, createdAt: Date.now(), range } satisfies Saved });
      setNote(r.note ?? "");
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const playFrom = (i: number) => {
    if (!saved) return;
    const [a, b] = hostVoices(settings.voice);
    stopSpeaking();
    playRef.current = { on: true, i };
    setPlaying(true);
    const step = (k: number) => {
      if (!playRef.current.on) return;
      if (k >= saved.lines.length) {
        playRef.current.on = false;
        setPlaying(false);
        setLine(-1);
        return;
      }
      playRef.current.i = k;
      setLine(k);
      const l = saved.lines[k];
      speak(l.text, { voice: l.speaker === "A" ? a : b, rate: settings.speechRate, onEnd: () => step(k + 1) });
    };
    step(i);
  };

  const pause = () => {
    playRef.current.on = false;
    stopSpeaking();
    setPlaying(false);
  };

  const stop = () => {
    pause();
    setLine(-1);
  };

  if (!canSpeak) {
    return <Note kind="warn">This browser cannot speak text aloud. Try Chrome, Edge, Safari or Firefox on a desktop.</Note>;
  }
  if (saved === undefined) return <Working label="Loading" />;

  const vs = voices();

  return (
    <div className="stack">
      <h2 className="title tool-title">Audio overview</h2>
      <p className="muted measure">
        Two hosts talk through the material so you can revise on a walk or a commute. Your device's voices read it aloud; nothing is uploaded for speech.
      </p>
      {!saved || busy ? (
        <>
          <RangePicker pageCount={doc.pageCount} value={range} onChange={setRange} />
          {busy ? (
            <Working label="Writing the script" status={status} />
          ) : (
            <div>
              <button className="btn primary" onClick={generate} disabled={!engineDoc}>
                <Sparkles aria-hidden="true" />
                Make an audio overview
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="player">
            <div className="cluster">
              {playing ? (
                <button className="btn primary" onClick={pause}>
                  <Pause aria-hidden="true" />
                  Pause
                </button>
              ) : (
                <button className="btn primary" onClick={() => playFrom(line >= 0 ? line : 0)}>
                  <Play aria-hidden="true" />
                  {line >= 0 ? "Resume" : "Play"}
                </button>
              )}
              <button className="icon-btn" onClick={stop} aria-label="Stop" disabled={line < 0}>
                <Square />
              </button>
              <span className="mono faint">
                {line >= 0 ? `${line + 1} / ${saved.lines.length}` : `${saved.lines.length} lines · about ${Math.max(1, Math.round(saved.lines.reduce((s, l) => s + l.text.split(/\s+/).length, 0) / 150 / settings.speechRate))} min`}
              </span>
            </div>
            <div className="cluster">
              <label className="cluster" style={{ gap: 8 }}>
                <span className="caps faint">Speed</span>
                <select className="select" style={{ minHeight: 32, width: 92 }} value={settings.speechRate} onChange={(e) => setSettings({ speechRate: Number(e.target.value) })}>
                  {[0.8, 1, 1.15, 1.3, 1.5, 1.75].map((r) => (
                    <option key={r} value={r}>
                      {r}×
                    </option>
                  ))}
                </select>
              </label>
              {vs.length > 1 && (
                <label className="cluster" style={{ gap: 8 }}>
                  <span className="caps faint">Voice</span>
                  <select className="select" style={{ minHeight: 32, width: 190 }} value={settings.voice} onChange={(e) => setSettings({ voice: e.target.value })}>
                    <option value="">Default</option>
                    {vs.map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>
          <ol className="script" role="list">
            {saved.lines.map((l, i) => (
              <li key={i} className={`script-line ${i === line ? "on" : ""}`}>
                <button onClick={() => playFrom(i)} aria-label={`Play from line ${i + 1}`}>
                  <span className={`host caps ${l.speaker}`}>{l.speaker === "A" ? "Host A" : "Host B"}</span>
                  <span>{l.text}</span>
                </button>
              </li>
            ))}
          </ol>
          <div className="cluster">
            <EngineTag engine={saved.engine} />
            <button
              className="btn small"
              onClick={async () => {
                stop();
                await db.kv.delete(key);
              }}
            >
              <RotateCcw aria-hidden="true" />
              Make a new one
            </button>
          </div>
        </>
      )}
      {err && <Note kind="error">{err}</Note>}
      {note && <Note kind="warn">{note}</Note>}
    </div>
  );
}
