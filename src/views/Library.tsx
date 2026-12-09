import { Camera, FilePlus2, GitBranch, Mic, MicOff, Plus, Search, SquarePlay, Trash2, Upload, X } from "lucide-react";
import { PhotoNotes } from "../components/PhotoNotes";
import { RepoAdder } from "../components/RepoAdder";
import { YouTubeAdder } from "../components/YouTubeAdder";
import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { StudyPrint } from "../components/StudyPrint";
import { StateStrip, Working, confirmAction, errorText, toast } from "../components/ui";
import { CODE_COLORS, db, deleteDoc, fmtCatalog, uid, type CodeColor, type DocRecord } from "../lib/db";
import { forgetEngineDoc } from "../lib/engine";
import { useCards, useCourses, useDocs, useNow } from "../lib/hooks";
import { addFile, addSampleAgain, addText } from "../lib/ingest";
import { forgetView } from "../lib/pdf";
import { go, href, openDoc, useRoute } from "../lib/router";
import { canDictate, dictate, type Dictation } from "../lib/speech";
import { fmtAgo, memoryCounts, pagePoints } from "../lib/stats";

type AddTab = "upload" | "paste" | "photo" | "record" | "youtube" | "repo";

interface Job {
  id: string;
  name: string;
  done: number;
  total: number;
  error?: string;
}

export default function Library() {
  const route = useRoute();
  const docs = useDocs();
  const cards = useCards();
  const courses = useCourses();
  const now = useNow(60_000);
  const adding = route.parts[0] === "add";
  const [q, setQ] = useState("");
  const [course, setCourse] = useState<string>("all");
  const [sort, setSort] = useState<"recent" | "catalog" | "title">("recent");

  const list = useMemo(() => {
    if (!docs) return [];
    const lower = q.trim().toLowerCase();
    let out = docs.filter(
      (d) =>
        (course === "all" || (course === "none" ? !d.courseId : d.courseId === course)) &&
        (!lower || d.title.toLowerCase().includes(lower) || fmtCatalog(d.catalog).toLowerCase().includes(lower)),
    );
    if (sort === "catalog") out = [...out].sort((a, b) => a.catalog - b.catalog);
    if (sort === "title") out = [...out].sort((a, b) => a.title.localeCompare(b.title));
    return out;
  }, [docs, q, course, sort]);

  if (!docs) return <Working label="Opening your library" />;

  return (
    <div className="stack loose">
      <div className="view-head">
        <div>
          <h1 className="title">Library</h1>
          <p>
            {docs.length} document{docs.length === 1 ? "" : "s"}. Everything stays in this browser.
          </p>
        </div>
        <div className="actions">
          {!adding && (
            <a className="btn primary" href={href("library", "add")}>
              <Plus aria-hidden="true" />
              Add material
            </a>
          )}
        </div>
      </div>

      {adding && <AddPanel onClose={() => go("library")} />}

      <section className="stack" aria-labelledby="shelf-head">
        <h2 id="shelf-head" className="sr-only">
          Documents
        </h2>
        <div className="lib-tools">
          <label className="lib-search">
            <Search aria-hidden="true" />
            <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title or number" aria-label="Filter documents" />
          </label>
          <div className="seg" role="group" aria-label="Course">
            <button aria-pressed={course === "all"} onClick={() => setCourse("all")}>
              All
            </button>
            {courses.map((c) => (
              <button key={c.id} aria-pressed={course === c.id} onClick={() => setCourse(c.id)}>
                {c.code || c.name}
              </button>
            ))}
            {courses.length > 0 && (
              <button aria-pressed={course === "none"} onClick={() => setCourse("none")}>
                No course
              </button>
            )}
          </div>
          <label className="cluster" style={{ gap: 8 }}>
            <span className="caps faint">Sort</span>
            <select className="select" style={{ width: 190, minHeight: 38 }} value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
              <option value="recent">Recently opened</option>
              <option value="catalog">Catalogue number</option>
              <option value="title">Title</option>
            </select>
          </label>
        </div>

        {list.length ? (
          <ul className="sleeves" role="list">
            {list.map((d) => {
              const dc = cards.filter((c) => c.docId === d.id);
              const c = courses.find((x) => x.id === d.courseId);
              return (
                <li key={d.id} className="sleeve">
                  <a className="sleeve-link" href={href("doc", d.id, "read")} aria-label={`${fmtCatalog(d.catalog)}, ${d.title}`}>
                    <div className="between">
                      <span className="cat">{fmtCatalog(d.catalog)}</span>
                      <span className="cluster" style={{ gap: 6 }}>
                        {d.sample && <span className="tag">Sample</span>}
                        {c && (
                          <span className="tag">
                            {c.code || c.name}
                          </span>
                        )}
                      </span>
                    </div>
                    <p className="sleeve-title">{d.title}</p>
                    <div className="sleeve-body">
                      <div className="sleeve-print">
                        {d.status === "ready" ? (
                          <StudyPrint size="mini" points={pagePoints(d, dc, now)} cards={dc} label={`Study print of ${d.title}`} animate={false} />
                        ) : null}
                      </div>
                      <dl className="readout sleeve-data">
                        <div>
                          <dt className="caps">Pages</dt>
                          <dd>{d.pageCount || "…"}</dd>
                        </div>
                        <div>
                          <dt className="caps">Cards</dt>
                          <dd>{dc.length}</dd>
                        </div>
                        <div>
                          <dt className="caps">Opened</dt>
                          <dd>{fmtAgo(d.openedAt, now)}</dd>
                        </div>
                      </dl>
                    </div>
                    {d.status === "processing" && <Working label="Reading pages" />}
                    {d.status === "error" && <p className="sleeve-error">{d.error ?? "Could not read this file."}</p>}
                    {d.status === "ready" && <StateStrip counts={memoryCounts(dc, now)} legend={false} />}
                  </a>
                  <DocMenu doc={d} />
                </li>
              );
            })}
          </ul>
        ) : docs.length ? (
          <p className="muted">No documents match. Clear the filter to see all {docs.length}.</p>
        ) : (
          <div className="empty">
            <p>Your library is empty. Add a PDF, paste notes, or put the sample guide back to try every tool.</p>
            <div className="cluster">
              <a className="btn primary" href={href("library", "add")}>
                Add material
              </a>
              <button
                className="btn"
                onClick={async () => {
                  const id = await addSampleAgain();
                  openDoc(id);
                }}
              >
                Add the sample guide
              </button>
            </div>
          </div>
        )}
      </section>

      <Courses />
    </div>
  );
}

function DocMenu({ doc }: { doc: DocRecord }) {
  const courses = useCourses();
  return (
    <div className="sleeve-menu">
      <label className="sr-only" htmlFor={`course-${doc.id}`}>
        Course for {doc.title}
      </label>
      <select
        id={`course-${doc.id}`}
        className="select"
        value={doc.courseId ?? ""}
        onChange={(e) => db.docs.update(doc.id, { courseId: e.target.value || undefined })}
      >
        <option value="">No course</option>
        {courses.map((c) => (
          <option key={c.id} value={c.id}>
            {c.code ? `${c.code} · ${c.name}` : c.name}
          </option>
        ))}
      </select>
      <button
        className="icon-btn"
        aria-label={`Delete ${doc.title}`}
        title="Delete document"
        onClick={async () => {
          const n = await db.cards.where("docId").equals(doc.id).count();
          const ok = await confirmAction(
            `Delete ${fmtCatalog(doc.catalog)}?`,
            `“${doc.title}” and everything made from it (${n} card${n === 1 ? "" : "s"}, quizzes, notes, chats) will be removed from this browser. This cannot be undone unless you have a backup.`,
          );
          if (!ok) return;
          forgetView(doc.id);
          forgetEngineDoc(doc.id);
          await deleteDoc(doc.id);
          toast(`${fmtCatalog(doc.catalog)} deleted.`);
        }}
      >
        <Trash2 />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Adding material                                                     */
/* ------------------------------------------------------------------ */

function AddPanel({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<AddTab>("upload");
  const courses = useCourses();
  const [courseId, setCourseId] = useState<string>("");
  return (
    <section className="panel add-panel" aria-labelledby="add-head">
      <div className="between">
        <h2 id="add-head" className="title" style={{ fontSize: "1.05rem" }}>
          Add material
        </h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close add material">
          <X />
        </button>
      </div>
      <div className="add-controls">
        <div className="seg" role="tablist" aria-label="How to add">
          <button role="tab" aria-selected={tab === "upload"} onClick={() => setTab("upload")}>
            <Upload aria-hidden="true" />
            Upload files
          </button>
          <button role="tab" aria-selected={tab === "paste"} onClick={() => setTab("paste")}>
            <FilePlus2 aria-hidden="true" />
            Paste text
          </button>
          <button role="tab" aria-selected={tab === "photo"} onClick={() => setTab("photo")}>
            <Camera aria-hidden="true" />
            Photo notes
          </button>
          <button role="tab" aria-selected={tab === "record"} onClick={() => setTab("record")}>
            <Mic aria-hidden="true" />
            Record a lecture
          </button>
          <button role="tab" aria-selected={tab === "youtube"} onClick={() => setTab("youtube")}>
            <SquarePlay aria-hidden="true" />
            YouTube video
          </button>
          <button role="tab" aria-selected={tab === "repo"} onClick={() => setTab("repo")}>
            <GitBranch aria-hidden="true" />
            Code repo
          </button>
        </div>
        <label className="cluster" style={{ gap: 10 }}>
          <span className="caps faint">Course</span>
          <select className="select" style={{ width: 200, minHeight: 38 }} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
            <option value="">None</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code ? `${c.code} · ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {tab === "upload" && <Uploader courseId={courseId || undefined} />}
      {tab === "paste" && <Paster courseId={courseId || undefined} />}
      {tab === "photo" && <PhotoNotes courseId={courseId || undefined} onAdded={(id) => openDoc(id, "breakdown")} />}
      {tab === "record" && <Recorder courseId={courseId || undefined} />}
      {tab === "youtube" && <YouTubeAdder courseId={courseId || undefined} onAdded={(id) => openDoc(id, "breakdown")} />}
      {tab === "repo" && <RepoAdder courseId={courseId || undefined} onAdded={(id) => openDoc(id, "breakdown")} />}
    </section>
  );
}

function Uploader({ courseId }: { courseId?: string }) {
  const [over, setOver] = useState(false);
  const [jobs, setJobs] = useState<Job[]>([]);
  const input = useRef<HTMLInputElement>(null);

  const run = async (files: FileList | File[]) => {
    const arr = [...files];
    if (!arr.length) return;
    let lastId = "";
    for (const f of arr) {
      const jid = uid();
      setJobs((j) => [...j, { id: jid, name: f.name, done: 0, total: 0 }]);
      try {
        lastId = await addFile(f, courseId, (done, total) => setJobs((j) => j.map((x) => (x.id === jid ? { ...x, done, total } : x))));
        setJobs((j) => j.filter((x) => x.id !== jid));
        toast(`Added “${f.name}”.`, { action: { label: "Open", run: () => openDoc(lastId) } });
      } catch (err) {
        setJobs((j) => j.map((x) => (x.id === jid ? { ...x, error: errorText(err) } : x)));
      }
    }
    if (arr.length === 1 && lastId) openDoc(lastId, "breakdown");
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) run(e.dataTransfer.files);
  };

  return (
    <div className="stack">
      <div
        className={`drop ${over ? "over" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
      >
        <Upload aria-hidden="true" />
        <p>
          Drop PDFs here, or text, Markdown and subtitle files (.txt .md .srt .vtt).
          <br />
          <span className="faint">Up to 200 MB each. Files never leave this browser unless you ask Claude about them.</span>
        </p>
        <button className="btn" onClick={() => input.current?.click()}>
          Choose files
        </button>
        <input
          ref={input}
          type="file"
          multiple
          accept="application/pdf,.pdf,.txt,.md,.markdown,.srt,.vtt,text/plain,text/markdown"
          hidden
          onChange={(e) => {
            if (e.target.files) run(e.target.files);
            e.target.value = "";
          }}
        />
      </div>
      {jobs.length > 0 && (
        <ul className="rows">
          {jobs.map((j) => (
            <li key={j.id} className="job">
              {j.error ? (
                <div className="between" style={{ padding: "12px 0" }}>
                  <span>
                    <strong>{j.name}</strong>
                    <span className="muted"> · {j.error}</span>
                  </span>
                  <button className="icon-btn" aria-label="Dismiss" onClick={() => setJobs((x) => x.filter((y) => y.id !== j.id))}>
                    <X />
                  </button>
                </div>
              ) : (
                <div style={{ padding: "12px 0" }}>
                  <Working label={j.name} status={j.total ? `Page ${j.done} of ${j.total}` : "Opening"} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Paster({ courseId }: { courseId?: string }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  return (
    <form
      className="stack"
      onSubmit={async (e) => {
        e.preventDefault();
        if (words < 20) return;
        setBusy(true);
        try {
          const id = await addText({ title: title || text.trim().split("\n")[0].slice(0, 80), text, origin: "paste", courseId });
          openDoc(id, "breakdown");
        } catch (err) {
          toast(errorText(err), { kind: "error" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="field">
        <span className="caps">Title</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Lecture 7: Enzyme kinetics" />
      </label>
      <label className="field">
        <span className="caps">Text</span>
        <textarea
          className="textarea"
          style={{ minHeight: 220 }}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste lecture notes, an article, a transcript from a video, or slides exported as text."
        />
        <span className="hint mono">{words} words{words > 0 && words < 20 ? " · at least 20 needed" : ""}</span>
      </label>
      <div>
        <button className="btn primary" type="submit" disabled={busy || words < 20}>
          {busy ? "Adding…" : "Add to library"}
        </button>
      </div>
    </form>
  );
}

function Recorder({ courseId }: { courseId?: string }) {
  const [title, setTitle] = useState("");
  const [finalText, setFinalText] = useState("");
  const [interim, setInterim] = useState("");
  const [on, setOn] = useState(false);
  const [err, setErr] = useState("");
  const [started, setStarted] = useState<number | null>(null);
  const rec = useRef<Dictation | null>(null);
  const now = useNow(1000);

  useEffect(() => () => rec.current?.stop(), []);

  if (!canDictate) {
    return (
      <div className="note warn">
        <MicOff aria-hidden="true" />
        <div>
          This browser has no built-in speech recognition. Use Chrome or Edge to record, or paste a transcript instead (many lecture platforms let you
          download one).
        </div>
      </div>
    );
  }

  const elapsed = started ? Math.floor((now - started) / 1000) : 0;
  const text = (finalText + (interim ? " " + interim : "")).trim();

  return (
    <div className="stack">
      <p className="muted" style={{ maxWidth: "70ch" }}>
        Folio writes down what it hears while you listen to a lecture. Your browser's speech service does the transcription (Chrome and Edge send the audio
        to their speech servers). Keep this tab open.
      </p>
      <label className="field">
        <span className="caps">Title</span>
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Week 4 lecture: Thermodynamics" />
      </label>
      <div className="cluster">
        {!on ? (
          <button
            className="btn primary"
            onClick={() => {
              setErr("");
              const d = dictate({
                onText: (f, i) => {
                  setFinalText(f);
                  setInterim(i);
                },
                onError: (m) => setErr(m),
                onEnd: () => setOn(false),
              });
              if (d) {
                rec.current = d;
                setOn(true);
                setStarted(Date.now());
              }
            }}
          >
            <Mic aria-hidden="true" />
            {finalText ? "Resume recording" : "Start recording"}
          </button>
        ) : (
          <button
            className="btn"
            onClick={() => {
              rec.current?.stop();
              setOn(false);
            }}
          >
            <MicOff aria-hidden="true" />
            Stop
          </button>
        )}
        {on && (
          <span className="mono" aria-live="off">
            <span className="rec-dot" aria-hidden="true" /> Recording {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
          </span>
        )}
        <span className="mono faint">{text ? text.split(/\s+/).length : 0} words</span>
      </div>
      {err && <div className="note error">{err}</div>}
      <div className="transcript" aria-live="polite">
        {text ? (
          <>
            {finalText}
            {interim && <span className="faint"> {interim}</span>}
          </>
        ) : (
          <span className="faint">The transcript appears here as you record.</span>
        )}
      </div>
      <div>
        <button
          className="btn primary"
          disabled={on || finalText.trim().split(/\s+/).length < 20}
          onClick={async () => {
            const id = await addText({
              title: title || `Lecture recording, ${new Date().toLocaleDateString()}`,
              text: finalText,
              origin: "recording",
              courseId,
            });
            openDoc(id, "breakdown");
          }}
        >
          Save to library
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Courses                                                             */
/* ------------------------------------------------------------------ */

function Courses() {
  const courses = useCourses();
  const docs = useDocs() ?? [];
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [color, setColor] = useState<CodeColor>(CODE_COLORS[courses.length % CODE_COLORS.length]);
  return (
    <section className="stack" aria-labelledby="courses-head">
      <h2 id="courses-head" className="caps rule-head">
        Courses
      </h2>
      {courses.length > 0 && (
        <ul className="rows">
          {courses.map((c) => (
            <li key={c.id} className="course-row">
              <span className="cat">{c.code || "—"}</span>
              <span>{c.name}</span>
              <span className="mono faint">{docs.filter((d) => d.courseId === c.id).length} docs</span>
              <button
                className="icon-btn"
                aria-label={`Delete course ${c.name}`}
                onClick={async () => {
                  const ok = await confirmAction(`Delete course ${c.code || c.name}?`, "Its documents stay in your library without a course.", "Delete course");
                  if (!ok) return;
                  await db.transaction("rw", db.courses, db.docs, async () => {
                    await db.docs.where("courseId").equals(c.id).modify({ courseId: undefined });
                    await db.courses.delete(c.id);
                  });
                }}
              >
                <Trash2 />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="course-form"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!name.trim()) return;
          await db.courses.put({ id: uid(), name: name.trim(), code: code.trim().toUpperCase(), color, createdAt: Date.now() });
          setName("");
          setCode("");
          setColor(CODE_COLORS[(courses.length + 1) % CODE_COLORS.length]);
        }}
      >
        <label className="field">
          <span className="caps">Code</span>
          <input className="input mono" value={code} onChange={(e) => setCode(e.target.value)} placeholder="BIO 201" maxLength={12} />
        </label>
        <label className="field" style={{ flex: 1 }}>
          <span className="caps">Course name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Cell biology" />
        </label>
        <button className="btn" type="submit" disabled={!name.trim()}>
          <Plus aria-hidden="true" />
          Add course
        </button>
      </form>
    </section>
  );
}
