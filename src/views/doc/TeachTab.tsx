import { useLiveQuery } from "dexie-react-hooks";
import { Mic, MicOff, RotateCcw, Send } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { EngineTag, Note, Working, errorText } from "../../components/ui";
import { db, type Engine } from "../../lib/db";
import { teachBack, type TeachBack } from "../../lib/engine";
import { canDictate, dictate, type Dictation } from "../../lib/speech";
import { fmtAgo, pct } from "../../lib/stats";
import { PageLink, type ToolProps } from "./shared";

interface TeachRecord {
  topic: string;
  explanation: string;
  result: TeachBack;
  engine: Engine;
  at: number;
}

export default function TeachTab({ doc, engineDoc, goPage }: ToolProps) {
  const key = `teach:${doc.id}`;
  const history = useLiveQuery(async () => ((await db.kv.get(key))?.value as TeachRecord[] | undefined) ?? [], [key]) ?? [];
  const bd = useLiveQuery(() => db.breakdowns.get(doc.id), [doc.id]);
  const terms = useMemo(() => (bd?.terms ?? []).slice(0, 14), [bd]);
  const [topic, setTopic] = useState("");
  const [text, setText] = useState("");
  const [interim, setInterim] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<TeachRecord | null>(null);
  const [listening, setListening] = useState(false);
  const rec = useRef<Dictation | null>(null);
  const base = useRef("");

  useEffect(() => () => rec.current?.stop(), []);

  const page = terms.find((t) => t.term.toLowerCase() === topic.trim().toLowerCase())?.page;
  const words = text.split(/\s+/).filter(Boolean).length;

  const toggleMic = () => {
    if (listening) {
      rec.current?.stop();
      return;
    }
    base.current = text ? text.trimEnd() + " " : "";
    rec.current = dictate({
      onText: (final, live) => {
        setText(base.current + final);
        setInterim(live);
      },
      onError: (m) => setErr(m),
      onEnd: () => {
        setListening(false);
        setInterim("");
        rec.current = null;
      },
    });
    if (rec.current) setListening(true);
  };

  const submit = async () => {
    if (!engineDoc || !topic.trim() || words < 5) return;
    rec.current?.stop();
    setBusy(true);
    setErr("");
    try {
      const r = await teachBack(engineDoc, topic.trim(), text.trim());
      const record: TeachRecord = { topic: topic.trim(), explanation: text.trim(), result: r.value, engine: r.engine, at: Date.now() };
      setResult(record);
      await db.kv.put({ key, value: [record, ...history].slice(0, 30) });
      if (r.note) setErr(r.note);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    const r = result.result;
    return (
      <div className="stack loose">
        <div className="stack">
          <h2 className="title tool-title">{result.topic}</h2>
          <div className="teach-score">
            <span className="display">{pct(r.score)}</span>
            <span className="muted">{r.score >= 0.8 ? "You could teach this." : r.score >= 0.5 ? "The core is there. A few gaps." : "Re-read this and try again."}</span>
          </div>
          <p className="measure">{r.feedback}</p>
          <EngineTag engine={result.engine} />
          {err && <Note kind="warn">{err}</Note>}
        </div>
        <div className="teach-cols">
          <section className="stack tight" aria-labelledby="tb-covered">
            <h3 id="tb-covered" className="caps rule-head">
              You covered
              <span className="aside mono">{r.covered.length}</span>
            </h3>
            {r.covered.length ? (
              <ul className="ticks">
                {r.covered.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">None of the key ideas yet.</p>
            )}
          </section>
          <section className="stack tight" aria-labelledby="tb-missing">
            <h3 id="tb-missing" className="caps rule-head">
              Missing
              <span className="aside mono">{r.missing.length}</span>
            </h3>
            {r.missing.length ? (
              <ul className="gaps">
                {r.missing.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nothing important left out.</p>
            )}
          </section>
        </div>
        <details className="your-words">
          <summary className="caps">Your explanation</summary>
          <p className="measure">{result.explanation}</p>
        </details>
        <div className="cluster">
          <button
            className="btn primary"
            onClick={() => {
              setResult(null);
              setText("");
              setErr("");
            }}
          >
            <RotateCcw aria-hidden="true" />
            Try again
          </button>
          {page && (
            <button className="btn" onClick={() => goPage(page)}>
              Read page {page}
            </button>
          )}
          <button
            className="btn"
            onClick={() => {
              setResult(null);
              setTopic("");
              setText("");
              setErr("");
            }}
          >
            New topic
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack loose">
      <section className="stack">
        <h2 className="title tool-title">Teach it back</h2>
        <p className="muted measure">
          Explain a concept in your own words, as if to a classmate who missed the lecture. You get a score for how much of the material's key ideas you covered, and what you left out.
        </p>
        <label className="field">
          <span className="caps">Concept</span>
          <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. spaced repetition" list="teach-terms" />
          <datalist id="teach-terms">
            {terms.map((t) => (
              <option key={t.term} value={t.term} />
            ))}
          </datalist>
        </label>
        {terms.length > 0 && !topic && (
          <div className="cluster" style={{ gap: 6 }} role="group" aria-label="Pick a key term">
            {terms.slice(0, 8).map((t) => (
              <button key={t.term} className="btn small" onClick={() => setTopic(t.term)}>
                {t.term}
              </button>
            ))}
          </div>
        )}
        {page && <PageLink page={page} goPage={goPage} />}
        <label className="field">
          <span className="between">
            <span className="caps">Your explanation</span>
            <span className="mono faint">{words} words</span>
          </span>
          <textarea
            className="textarea"
            style={{ minHeight: 200 }}
            value={text + (interim ? (text ? " " : "") + interim : "")}
            onChange={(e) => {
              setText(e.target.value);
              setInterim("");
            }}
            readOnly={listening}
            placeholder="Start with what it is, then why it matters, then an example."
          />
        </label>
        {busy ? (
          <Working label="Checking your explanation" />
        ) : (
          <div className="cluster">
            <button className="btn primary" onClick={submit} disabled={!engineDoc || !topic.trim() || words < 5}>
              <Send aria-hidden="true" />
              Check my explanation
            </button>
            {canDictate && (
              <button className="btn" onClick={toggleMic} aria-pressed={listening}>
                {listening ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
                {listening ? "Stop speaking" : "Say it out loud"}
              </button>
            )}
            {words > 0 && words < 5 && <span className="mono faint">Write at least 5 words</span>}
          </div>
        )}
        {err && <Note kind="error">{err}</Note>}
      </section>

      {history.length > 0 && (
        <section className="stack" aria-labelledby="tb-hist">
          <h2 id="tb-hist" className="caps rule-head">
            Earlier attempts
            <span className="aside mono">{history.length}</span>
          </h2>
          <ul className="rows">
            {history.slice(0, 8).map((h) => (
              <li key={h.at}>
                <button className="row-btn" onClick={() => setResult(h)}>
                  <span className="quiz-title">{h.topic}</span>
                  <span className="cluster mono faint" style={{ gap: 10 }}>
                    <span>{fmtAgo(h.at)}</span>
                    <span>{pct(h.result.score)}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
