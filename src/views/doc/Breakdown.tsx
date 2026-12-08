import { useLiveQuery } from "dexie-react-hooks";
import { Download, Route as RouteIcon, MessageSquareText, RotateCcw, Sparkles } from "lucide-react";
import { useRef, useState } from "react";
import { EngineTag, Note, Working, download, errorText } from "../../components/ui";
import { db, type Breakdown as BreakdownRecord } from "../../lib/db";
import { breakdown, type PageRange } from "../../lib/engine";
import { go, href } from "../../lib/router";
import { createRoadmap } from "../../lib/roadmap";
import { fmtAgo } from "../../lib/stats";
import { PageLink, RangePicker, type ToolProps } from "./shared";
import { Tex } from "../../lib/math";

export default function Breakdown({ doc, engineDoc, goPage, onAsk }: ToolProps) {
  const saved = useLiveQuery(async () => (await db.breakdowns.get(doc.id)) ?? null, [doc.id]);
  const [range, setRange] = useState<PageRange>({ from: 1, to: doc.pageCount });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const [redo, setRedo] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const run = async () => {
    if (!engineDoc) return;
    setBusy(true);
    setErr("");
    setNote("");
    setStatus("");
    abort.current = new AbortController();
    try {
      const r = await breakdown(engineDoc, range, { onStatus: setStatus, signal: abort.current.signal });
      const rec: BreakdownRecord = { docId: doc.id, engine: r.engine, createdAt: Date.now(), ...r.value };
      await db.breakdowns.put(rec);
      setNote(r.note ?? "");
      setRedo(false);
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (saved === undefined) return <Working label="Loading" />;

  if (!saved || redo) {
    return (
      <div className="stack">
        <div className="tool-intro">
          <h2 className="title tool-title">Break it down</h2>
          <p className="muted">
            A summary you could repeat from memory, the document's sections with their key points, every term you need to define, and the questions an
            examiner would likely set. Each item links to its page.
          </p>
        </div>
        <RangePicker pageCount={doc.pageCount} value={range} onChange={setRange} />
        {busy ? (
          <div className="stack tight">
            <Working label="Breaking down" status={status} />
            <button className="btn small" style={{ justifySelf: "start" }} onClick={() => abort.current?.abort()}>
              Stop
            </button>
          </div>
        ) : (
          <div className="cluster">
            <button className="btn primary" onClick={run} disabled={!engineDoc}>
              <Sparkles aria-hidden="true" />
              Break down {range.from === 1 && range.to === doc.pageCount ? "the whole document" : `pages ${range.from}–${range.to}`}
            </button>
            {redo && (
              <button className="btn" onClick={() => setRedo(false)}>
                Keep the current one
              </button>
            )}
          </div>
        )}
        {err && <Note kind="error">{err}</Note>}
      </div>
    );
  }

  const md = toMarkdown(doc.title, saved);

  return (
    <div className="stack loose breakdown">
      <div className="between tool-head">
        <span className="cluster" style={{ gap: 8 }}>
          <EngineTag engine={saved.engine} />
          <span className="mono faint">{fmtAgo(saved.createdAt)}</span>
        </span>
        <span className="cluster" style={{ gap: 6 }}>
          <button className="btn small primary" onClick={() => void learnAsRoadmap(doc.id, doc.title)}>
            <RouteIcon aria-hidden="true" />
            Learn it as a roadmap
          </button>
          <button className="btn small" onClick={() => download(`${doc.title} - breakdown.md`, new Blob([md], { type: "text/markdown" }))}>
            <Download aria-hidden="true" />
            Markdown
          </button>
          <button className="btn small" onClick={() => setRedo(true)}>
            <RotateCcw aria-hidden="true" />
            Redo
          </button>
        </span>
      </div>
      {note && <Note kind="warn">{note}</Note>}

      <section className="stack tight" aria-labelledby="bd-tldr">
        <h2 id="bd-tldr" className="caps rule-head">
          In short
        </h2>
        <p className="tldr"><Tex text={saved.tldr} /></p>
        {saved.overview && saved.overview !== saved.tldr && <p className="muted measure"><Tex text={saved.overview} /></p>}
      </section>

      {saved.sections.length > 0 && (
        <section className="stack" aria-labelledby="bd-sections">
          <h2 id="bd-sections" className="caps rule-head">
            Sections
            <span className="aside mono">{saved.sections.length}</span>
          </h2>
          <ol className="bd-sections">
            {saved.sections.map((s, i) => (
              <li key={i}>
                <div className="between">
                  <h3 className="bd-sec-title">{s.title}</h3>
                  <PageLink page={s.page} goPage={goPage} />
                </div>
                <p><Tex text={s.summary} /></p>
                {s.points.length > 0 && (
                  <ul className="bd-points">
                    {s.points.map((p, k) => (
                      <li key={k}><Tex text={p} /></li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {saved.terms.length > 0 && (
        <section className="stack" aria-labelledby="bd-terms">
          <h2 id="bd-terms" className="caps rule-head">
            Key terms
            <span className="aside mono">{saved.terms.length}</span>
          </h2>
          <dl className="glossary">
            {saved.terms.map((t, i) => (
              <div key={i}>
                <dt>
                  {t.term}
                  <PageLink page={t.page} goPage={goPage} />
                </dt>
                <dd><Tex text={t.definition} /></dd>
              </div>
            ))}
          </dl>
          <a className="btn" style={{ justifySelf: "start" }} href={href("doc", doc.id, "cards")}>
            Turn these into flashcards
          </a>
        </section>
      )}

      {saved.examQuestions.length > 0 && (
        <section className="stack" aria-labelledby="bd-exam">
          <h2 id="bd-exam" className="caps rule-head">
            Likely exam questions
          </h2>
          <ol className="rows">
            {saved.examQuestions.map((q, i) => (
              <li key={i}>
                <button className="row-btn exam-q" onClick={() => onAsk(`Help me answer this exam question: ${q}`)} aria-label={`Ask about: ${q}`}>
                  <span className="mono faint">{String(i + 1).padStart(2, "0")}</span>
                  <Tex text={q} />
                  <MessageSquareText aria-hidden="true" className="faint" />
                </button>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

function toMarkdown(title: string, b: BreakdownRecord): string {
  const out = [`# ${title}`, "", "## In short", "", b.tldr, ""];
  if (b.overview) out.push(b.overview, "");
  for (const s of b.sections) {
    out.push(`## ${s.title} (p. ${s.page})`, "", s.summary, "");
    for (const p of s.points) out.push(`- ${p}`);
    out.push("");
  }
  if (b.terms.length) {
    out.push("## Key terms", "");
    for (const t of b.terms) out.push(`- **${t.term}**: ${t.definition}${t.page ? ` (p. ${t.page})` : ""}`);
    out.push("");
  }
  if (b.examQuestions.length) {
    out.push("## Likely exam questions", "");
    b.examQuestions.forEach((q, i) => out.push(`${i + 1}. ${q}`));
  }
  return out.join("\n");
}

/** Opens this document's roadmap, building one the first time. */
async function learnAsRoadmap(docId: string, title: string) {
  const existing = await db.roadmaps.where("docId").equals(docId).filter((r) => r.status !== "error").first();
  if (existing) return go("roadmap", existing.id);
    go("roadmap", await createRoadmap({ docId, subject: title }));
}

