import { useLiveQuery } from "dexie-react-hooks";
import { FocusBar } from "../../components/FocusBar";
import { Download, Eye, FilePlus2, Pencil, Sparkles, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { EngineTag, Note as Callout, Working, confirmAction, download, errorText } from "../../components/ui";
import { db, uid, type Note } from "../../lib/db";
import { makeNotes, type PageRange } from "../../lib/engine";
import { Markdown } from "../../lib/markdown";
import { fmtAgo } from "../../lib/stats";
import { RangePicker, type ToolProps } from "./shared";

export default function NotesTab({ doc, engineDoc }: ToolProps) {
  const notes = useLiveQuery(() => db.notes.where("docId").equals(doc.id).reverse().sortBy("updatedAt"), [doc.id]) ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const [range, setRange] = useState<PageRange>({ from: 1, to: doc.pageCount });
  const [style, setStyle] = useState<"cornell" | "outline">("cornell");
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState("");
  const [err, setErr] = useState("");
  const abort = useRef<AbortController | null>(null);
  const open = notes.find((n) => n.id === openId);

  const generate = async () => {
    if (!engineDoc) return;
    setBusy(true);
    setErr("");
    setLive("");
    abort.current = new AbortController();
    try {
      const r = await makeNotes(engineDoc, range, style, { onText: setLive, signal: abort.current.signal });
      const id = uid();
      await db.notes.put({
        id,
        docId: doc.id,
        title: `${style === "cornell" ? "Cornell notes" : "Outline"}, ${range.from === 1 && range.to === doc.pageCount ? "whole document" : `pages ${range.from}–${range.to}`}`,
        markdown: r.value + (r.note ? `\n\n_${r.note}_` : ""),
        kind: style,
        source: r.engine,
        updatedAt: Date.now(),
      });
      setOpenId(id);
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setLive("");
    }
  };

  const blank = async () => {
    const id = uid();
    await db.notes.put({ id, docId: doc.id, title: "My notes", markdown: "", kind: "free", source: "manual", updatedAt: Date.now() });
    setOpenId(id);
  };

  if (open) return <NoteEditor note={open} onClose={() => setOpenId(null)} />;

  return (
    <div className="stack loose">
      <section className="stack">
        <h2 className="title tool-title">Notes</h2>
        <div className="seg" role="group" aria-label="Note style">
          <button aria-pressed={style === "cornell"} onClick={() => setStyle("cornell")}>
            Cornell
          </button>
          <button aria-pressed={style === "outline"} onClick={() => setStyle("outline")}>
            Outline
          </button>
        </div>
        <p className="muted measure">
          {style === "cornell"
            ? "Cue questions on the left, notes on the right, a summary at the end. Cover the right column and answer the cues to revise."
            : "A nested outline of every section with the key terms in bold."}
        </p>
        <RangePicker pageCount={doc.pageCount} value={range} onChange={setRange} />
        {busy ? (
          <div className="stack tight">
            {live ? <div className="note-live"><Markdown text={live} /></div> : <Working label="Writing notes" />}
            <button className="btn small" style={{ justifySelf: "start" }} onClick={() => abort.current?.abort()}>
              Stop
            </button>
          </div>
        ) : (
          <div className="cluster">
            <button className="btn primary" onClick={generate} disabled={!engineDoc}>
              <Sparkles aria-hidden="true" />
              Write {style === "cornell" ? "Cornell notes" : "an outline"}
            </button>
            <button className="btn" onClick={blank}>
              <FilePlus2 aria-hidden="true" />
              Blank note
            </button>
          </div>
        )}
        {err && <Callout kind="error">{err}</Callout>}
      </section>

      {notes.length > 0 && (
        <section className="stack" aria-labelledby="notes-list">
          <h2 id="notes-list" className="caps rule-head">
            Saved notes
            <span className="aside mono">{notes.length}</span>
          </h2>
          <ul className="rows">
            {notes.map((n) => (
              <li key={n.id}>
                <button className="row-btn note-row" onClick={() => setOpenId(n.id)}>
                  <span className="stack tight" style={{ gap: 2, minWidth: 0 }}>
                    <span className="quiz-title">{n.title}</span>
                    <span className="mono faint">
                      {fmtAgo(n.updatedAt)} · {n.markdown.split(/\s+/).filter(Boolean).length} words
                    </span>
                  </span>
                  <EngineTag engine={n.source} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function NoteEditor({ note, onClose }: { note: Note; onClose: () => void }) {
  const [title, setTitle] = useState(note.title);
  const [md, setMd] = useState(note.markdown);
  const [edit, setEdit] = useState(note.kind === "free" && !note.markdown);
  const [saved, setSaved] = useState(true);

  useEffect(() => {
    if (md === note.markdown && title === note.title) return;
    setSaved(false);
    const t = window.setTimeout(async () => {
      await db.notes.update(note.id, { markdown: md, title: title.trim() || "Untitled note", updatedAt: Date.now() });
      setSaved(true);
    }, 600);
    return () => window.clearTimeout(t);
  }, [md, title, note.id, note.markdown, note.title]);

  return (
    <div className="stack">
      <div className="between tool-head">
        <button className="link" onClick={onClose}>
          ← All notes
        </button>
        <span className="cluster" style={{ gap: 6 }}>
          <span className="mono faint">{saved ? "Saved" : "Saving…"}</span>
          <button className="btn small" aria-pressed={edit} onClick={() => setEdit((e) => !e)}>
            {edit ? <Eye aria-hidden="true" /> : <Pencil aria-hidden="true" />}
            {edit ? "Preview" : "Edit"}
          </button>
          <button className="btn small" onClick={() => download(`${title}.md`, new Blob([md], { type: "text/markdown" }))}>
            <Download aria-hidden="true" />
            .md
          </button>
          <button
            className="icon-btn"
            aria-label="Delete note"
            onClick={async () => {
              if (await confirmAction("Delete this note?", "It will be removed from this browser.")) {
                await db.notes.delete(note.id);
                onClose();
              }
            }}
          >
            <Trash2 />
          </button>
        </span>
      </div>
      <label className="sr-only" htmlFor="note-title">
        Note title
      </label>
      <input id="note-title" className="doc-title note-title" value={title} onChange={(e) => setTitle(e.target.value)} />
      {edit ? (
        <textarea
          className="textarea note-editor"
          value={md}
          onChange={(e) => setMd(e.target.value)}
          placeholder="Write in Markdown: # headings, - lists, **bold**, $maths$."
          aria-label="Note text"
          autoFocus
        />
      ) : md.trim() ? (
        <>
          <FocusBar className="compact" />
          <Markdown text={md} />
        </>
      ) : (
        <p className="muted">Empty note. Choose Edit to write.</p>
      )}
    </div>
  );
}
