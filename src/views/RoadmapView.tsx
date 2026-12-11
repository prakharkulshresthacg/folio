import { useLiveQuery } from "dexie-react-hooks";
import { FocusBar } from "../components/FocusBar";
import { StepLesson } from "../components/StepLesson";
import { award } from "../lib/game";
import { ArrowLeft, BookOpen, Check, ChevronDown, Eye, GraduationCap, Map as MapIcon, Play, RotateCw, Square, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from "react";
import { RepoAdder } from "../components/RepoAdder";
import { YouTubeAdder } from "../components/YouTubeAdder";
import { EngineTag, Note, Working, confirmAction, errorText, toast } from "../components/ui";
import { db, fmtCatalog, type ClusterState, type DocRecord, type Roadmap, type RoadmapCluster } from "../lib/db";
import { useDocs } from "../lib/hooks";
import { addFile } from "../lib/ingest";
import { Markdown } from "../lib/markdown";
import { Tex } from "../lib/math";
import { fmtTime } from "../lib/youtube";
import { build, createRoadmap, fmtMinutes, markStaleRoadmaps, onRoadmapStatus, roadmapStatus, teach } from "../lib/roadmap";
import { go, href, openDoc, useRoute } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";

let booted = false;

export default function RoadmapView() {
  const route = useRoute();
  useEffect(() => {
    if (booted) return;
    booted = true;
    void markStaleRoadmaps();
  }, []);
  const id = route.parts[0];
  return id ? <Plan id={id} /> : <Hub preDoc={route.query.get("doc") ?? ""} />;
}

const useStatus = (id: string) => useSyncExternalStore(onRoadmapStatus, () => roadmapStatus(id));

/* ------------------------------------------------------------------ */
/* Hub                                                                 */
/* ------------------------------------------------------------------ */

const BRIEF_CHIPS = [
  "I'm a complete beginner.",
  "My exam is in 2 weeks.",
  "Exam-focused: what gets tested most.",
  "Keep it short: 4 to 6 clusters.",
  "Go deep: proofs and edge cases.",
  "Lots of practice problems.",
];

function Hub({ preDoc }: { preDoc: string }) {
  const settings = useSettings();
  const on = claudeOn(settings);
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");
  const maps = useLiveQuery(() => db.roadmaps.orderBy("createdAt").reverse().toArray(), []) ?? [];
  const [docId, setDocId] = useState(preDoc);
  const [subject, setSubject] = useState("");
  const [brief, setBrief] = useState("");
  const [over, setOver] = useState(false);
  const [upload, setUpload] = useState<{ name: string; done: number; total: number; error?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => setDocId(preDoc), [preDoc]);

  const start = async (opts: { docId?: string; subject: string }) => {
    setBusy(true);
    try {
      const id = await createRoadmap({ ...opts, instructions: brief });
      go("roadmap", id);
    } catch (e) {
      toast(errorText(e), { kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const onFiles = async (files: FileList | File[]) => {
    const f = [...files][0];
    if (!f) return;
    setUpload({ name: f.name, done: 0, total: 0 });
    try {
      const id = await addFile(f, undefined, (done, total) => setUpload({ name: f.name, done, total }));
      setUpload(null);
      const doc = await db.docs.get(id);
      await start({ docId: id, subject: doc?.title ?? f.name });
    } catch (e) {
      setUpload({ name: f.name, done: 0, total: 0, error: errorText(e) });
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) void onFiles(e.dataTransfer.files);
  };

  return (
    <div className="stack loose">
      <header className="view-head">
        <div className="stack tight">
          <h1 className="title">Roadmap</h1>
          <p className="muted measure">
            Give Folio a chapter, a whole course pack or a subject. It splits it into clusters of ideas to learn in order, tells you how many there are, what each one is, how long it takes and how to approach it, then teaches you one cluster at a time.
          </p>
        </div>
      </header>

      <section className="rm-new" aria-label="New roadmap">
        <div className="rm-brief">
          <label className="caps faint" htmlFor="rm-brief">
            Instructions for the roadmap <span className="aside">· optional</span>
          </label>
          <textarea
            id="rm-brief"
            className="textarea"
            rows={3}
            value={brief}
            onChange={(e) => setBrief(e.target.value)}
            maxLength={4000}
            placeholder="Tell the AI what kind of roadmap to make. e.g. I'm a beginner, my exam is in 2 weeks, focus on chapters 3–5 and skip the history, keep each cluster under 30 minutes."
          />
          <div className="rm-brief-chips" aria-label="Add a common instruction">
            {BRIEF_CHIPS.map((c) => (
              <button
                key={c}
                type="button"
                className="chip-btn"
                onClick={() => setBrief((b) => (b.trim() ? `${b.trim().replace(/[.]?$/, ".")} ${c}` : c))}
              >
                + {c}
              </button>
            ))}
          </div>
          <span className="faint small">
            {on ? "Used for any file, video, repo, library document or subject you map below, and for the lessons it teaches." : "Instructions need Claude: add your API key in Settings. Offline maps follow the file's own structure."}
          </span>
        </div>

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
            Drop a PDF, text or Markdown file to map it.
            <br />
            <span className="faint">It is added to your Library too.</span>
          </p>
          <button className="btn primary" onClick={() => input.current?.click()} disabled={busy || !!upload}>
            Choose a file
          </button>
          <input
            ref={input}
            type="file"
            accept="application/pdf,.pdf,.txt,.md,.markdown,.srt,.vtt,text/plain,text/markdown"
            hidden
            onChange={(e) => {
              if (e.target.files) void onFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>
        {upload && (upload.error ? <Note kind="error">{upload.error}</Note> : <Working label={`Reading ${upload.name}`} status={upload.total ? `${upload.done} of ${upload.total} pages` : undefined} />)}

        <details className="rm-yt">
          <summary className="caps">Or map a YouTube video</summary>
          <YouTubeAdder
            submitLabel="Map this video"
            onAdded={async (docId) => {
              const doc = await db.docs.get(docId);
              await start({ docId, subject: doc?.title ?? "YouTube video" });
            }}
          />
        </details>

        <details className="rm-yt">
          <summary className="caps">Or map a code repository</summary>
          <RepoAdder
            submitLabel="Map"
            onAdded={async (docId) => {
              const doc = await db.docs.get(docId);
              await start({ docId, subject: doc?.title ?? "Code repository" });
            }}
          />
        </details>

        <div className="rm-or">
          <div className="stack tight">
            <span className="caps faint">Or map something in your library</span>
            <div className="cluster" style={{ gap: 8 }}>
              <select className="select" value={docId} onChange={(e) => setDocId(e.target.value)} style={{ maxWidth: 420 }} aria-label="Library document">
                <option value="">Choose a document</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {fmtCatalog(d.catalog)} · {d.title}
                  </option>
                ))}
              </select>
              <button className="btn" disabled={!docId || busy} onClick={() => start({ docId, subject: docs.find((d) => d.id === docId)?.title ?? "" })}>
                <MapIcon aria-hidden="true" />
                Map it
              </button>
            </div>
          </div>
          <div className="stack tight">
            <span className="caps faint">Or a subject, with no file</span>
            <div className="cluster" style={{ gap: 8 }}>
              <input
                className="input"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && subject.trim() && on && start({ subject: subject.trim() })}
                placeholder="e.g. Organic chemistry: reaction mechanisms"
                style={{ maxWidth: 420, flex: 1 }}
                disabled={!on}
              />
              <button className="btn" disabled={!on || !subject.trim() || busy} onClick={() => start({ subject: subject.trim() })}>
                <MapIcon aria-hidden="true" />
                Plan it
              </button>
            </div>
            {!on && <span className="faint small">Needs Claude: add your API key in Settings. Files work offline.</span>}
          </div>
        </div>
      </section>

      <section className="stack tight" aria-labelledby="rm-list">
        <h2 id="rm-list" className="caps rule-head">
          Your roadmaps <span className="aside mono">{maps.length}</span>
        </h2>
        {maps.length === 0 ? (
          <p className="faint">Nothing mapped yet. Try the sample guide in your Library.</p>
        ) : (
          <ol className="rows">
            {maps.map((m) => (
              <MapRow key={m.id} m={m} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function MapRow({ m }: { m: Roadmap }) {
  const status = useStatus(m.id);
  const done = m.clusters.filter((_, i) => m.progress[i] === "done").length;
  const n = m.clusters.length;
  return (
    <li className="lang-row">
      <a className="lang-row-main rm-row" href={href("roadmap", m.id)}>
        <span className="lang-row-title">{m.subject}</span>
        <span className="mono faint small">
          {m.status === "building" ? status ?? "Building…" : m.status === "error" ? "Stopped" : `${n} cluster${n === 1 ? "" : "s"} · ${fmtMinutes(m.clusters.reduce((a, c) => a + c.minutes, 0))}`}
        </span>
        {m.status === "ready" && n > 0 ? (
          <span className="rm-row-meter" aria-label={`${done} of ${n} done`}>
            {m.clusters.map((_, i) => (
              <i key={i} className={m.progress[i] ?? "todo"} />
            ))}
          </span>
        ) : (
          <span />
        )}
      </a>
      <button
        className="icon-btn"
        aria-label={`Delete roadmap ${m.subject}`}
        onClick={async () => {
          if (await confirmAction("Delete this roadmap?", "Its clusters, lessons and progress will be removed. The document stays in your Library.")) await db.roadmaps.delete(m.id);
        }}
      >
        <Trash2 aria-hidden="true" />
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* One roadmap                                                         */
/* ------------------------------------------------------------------ */

const LEVEL_LABEL: Record<RoadmapCluster["level"], string> = { foundation: "Foundation", core: "Core", advanced: "Advanced" };

function Plan({ id }: { id: string }) {
  const r = useLiveQuery(() => db.roadmaps.get(id).then((x) => x ?? null), [id]);
  const video = useLiveQuery(async () => (r?.docId ? (await db.docs.get(r.docId))?.video : undefined), [r?.docId]);
  const status = useStatus(id);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (r) document.title = `${r.subject} · Roadmap · Folio`;
  }, [r?.subject]);

  // Open the cluster to work on next, once.
  const opened = useRef(false);
  useEffect(() => {
    if (!r || r.status !== "ready" || opened.current) return;
    opened.current = true;
    const next = r.clusters.findIndex((_, i) => r.progress[i] !== "done");
    setOpen(next >= 0 ? next : null);
  }, [r?.status]);

  if (r === undefined) return <Working label="Opening" />;
  if (r === null)
    return (
      <div className="stack">
        <p>This roadmap is gone.</p>
        <a className="btn" href={href("roadmap")}>
          Back to Roadmap
        </a>
      </div>
    );

  const back = (
    <a className="btn ghost small" href={href("roadmap")} style={{ justifySelf: "start" }}>
      <ArrowLeft aria-hidden="true" />
      All roadmaps
    </a>
  );

  if (r.status === "building")
    return (
      <div className="stack">
        {back}
        <Working label={`Mapping ${r.subject}`} status={status} />
      </div>
    );
  if (r.status === "error")
    return (
      <div className="stack" style={{ maxWidth: 560 }}>
        {back}
        <Note kind="warn">{r.error}</Note>
        <button className="btn" style={{ justifySelf: "start" }} onClick={() => void build(id)}>
          <RotateCw aria-hidden="true" />
          Try again
        </button>
      </div>
    );

  const n = r.clusters.length;
  const done = r.clusters.filter((_, i) => r.progress[i] === "done").length;
  const total = r.clusters.reduce((a, c) => a + c.minutes, 0);
  const left = r.clusters.reduce((a, c, i) => a + (r.progress[i] === "done" ? 0 : c.minutes), 0);
  const next = r.clusters.findIndex((_, i) => r.progress[i] !== "done");

  const setState = async (i: number, s: ClusterState) => {
    const cur = await db.roadmaps.get(id);
    if (!cur) return;
    await db.roadmaps.update(id, { progress: { ...cur.progress, [i]: s } });
    if (s === "done") {
      if (cur.progress[i] !== "done") award(15, "cluster");
      const after = cur.clusters.findIndex((_, k) => k > i && (cur.progress[k] ?? "todo") !== "done");
      setOpen(after >= 0 ? after : null);
      if (after >= 0) setTimeout(() => document.getElementById(`cl-${after}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
      else toast("Roadmap complete. Run a practice quiz to lock it in.");
    }
  };

  return (
    <div className="rm-plan">
      {back}
      <header className="rm-head">
        <div className="stack tight">
          <p className="mono faint small">
            ROADMAP <EngineTag engine={r.engine} />
          </p>
          <h1 className="title">{r.subject}</h1>
        </div>
        <dl className="rm-readout">
          <div>
            <dt className="caps faint">Clusters</dt>
            <dd className="rm-big">{n}</dd>
          </div>
          <div>
            <dt className="caps faint">Total time</dt>
            <dd>{fmtMinutes(total)}</dd>
          </div>
          <div>
            <dt className="caps faint">Done</dt>
            <dd>
              {done} / {n}
            </dd>
          </div>
          <div>
            <dt className="caps faint">Left</dt>
            <dd>{done === n ? "Nothing" : fmtMinutes(left)}</dd>
          </div>
        </dl>
      </header>
      {r.note && <Note>{r.note}</Note>}
      {r.engine === "offline" && claudeOn() && (
        <button
          className="btn small"
          style={{ justifySelf: "start" }}
          onClick={async () => {
            const started = Object.keys(r.progress).length > 0;
            if (started && !(await confirmAction("Rebuild with Claude?", "The clusters are planned again, so your progress on this roadmap is reset. Cards and the document stay.", "Rebuild"))) return;
            void build(id);
          }}
        >
          <RotateCw aria-hidden="true" />
          Rebuild with Claude{r.instructions ? " using your instructions" : ""}
        </button>
      )}
      {r.instructions && (
        <details className="rm-brief-used">
          <summary className="caps faint">Your instructions</summary>
          <p className="small">{r.instructions}</p>
        </details>
      )}

      <div className="rm-intro">
        <section className="stack tight" aria-labelledby="rm-ov">
          <h2 id="rm-ov" className="caps rule-head">
            The big picture
          </h2>
          <p className="measure">
            <Tex text={r.overview} />
          </p>
        </section>
        {r.strategy.length > 0 && (
          <section className="stack tight" aria-labelledby="rm-st">
            <h2 id="rm-st" className="caps rule-head">
              How to approach it
            </h2>
            <ol className="rm-strategy">
              {r.strategy.map((s, i) => (
                <li key={i}>
                  <Tex text={s} />
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>

      <section aria-labelledby="rm-cl" className="stack tight">
        <h2 id="rm-cl" className="caps rule-head">
          The clusters, in order
        </h2>
        <ol className="rm-track" aria-label="Clusters">
          {r.clusters.map((c, i) => (
            <Cluster
              key={i}
              r={r}
              video={video}
              c={c}
              i={i}
              state={r.progress[i] ?? "todo"}
              isNext={i === next}
              open={open === i}
              onToggle={() => setOpen(open === i ? null : i)}
              setState={(s) => setState(i, s)}
            />
          ))}
        </ol>
      </section>

      {r.docId && (
        <div className="cluster">
          <a className="btn" href={href("practice", "quiz", r.docId)}>
            Quiz me on all of it
          </a>
          <a className="btn ghost" href={href("doc", r.docId, "cards")}>
            Flashcards
          </a>
        </div>
      )}
    </div>
  );
}

function Cluster({
  r,
  video,
  c,
  i,
  state,
  isNext,
  open,
  onToggle,
  setState,
}: {
  r: Roadmap;
  video?: DocRecord["video"];
  c: RoadmapCluster;
  i: number;
  state: ClusterState;
  isNext: boolean;
  open: boolean;
  onToggle: () => void;
  setState: (s: ClusterState) => void;
}) {
  const [answer, setAnswer] = useState(false);
  const [live, setLive] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const needs = c.dependsOn.filter((d) => r.progress[d] !== "done");
  const timed = video?.timed && c.pages ? video.starts : null;
  const pageLabel = !c.pages
    ? null
    : timed
      ? `${fmtTime(timed[c.pages.from - 1] ?? 0)}–${timed[c.pages.to] !== undefined ? fmtTime(timed[c.pages.to]) : "end"}`
      : c.pages.from === c.pages.to
        ? `p. ${c.pages.from}`
        : `pp. ${c.pages.from}–${c.pages.to}`;

  const teachMe = async () => {
    if (state === "todo") setState("doing");
    setLive("");
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      await teach(r, i, (t) => setLive(t), ctrl.signal);
    } catch (e) {
      if (!(e instanceof Error && /Stopped/.test(e.message))) toast(errorText(e), { kind: "error" });
    } finally {
      setLive(null);
      abort.current = null;
    }
  };

  return (
    <li id={`cl-${i}`} className={`rm-cl ${state} ${isNext ? "next" : ""} ${open ? "open" : ""}`}>
      <span className="rm-num mono" aria-hidden="true">
        {state === "done" ? <Check /> : String(i + 1).padStart(2, "0")}
      </span>
      <div className="rm-cl-body">
        <button className="rm-cl-head" onClick={onToggle} aria-expanded={open}>
          <span className="stack tight grow">
            <span className="mono faint small rm-cl-meta">
              {isNext && state !== "done" && <span className="rm-next">UP NEXT</span>}
              <span>{LEVEL_LABEL[c.level].toUpperCase()}</span>
              <span>{fmtMinutes(c.minutes)}</span>
              {pageLabel && <span>{pageLabel}</span>}
              {state === "doing" && <span>IN PROGRESS</span>}
              {state === "done" && <span>DONE</span>}
            </span>
            <span className="rm-cl-title">{c.title}</span>
            <span className="rm-cl-sum">
              <Tex text={c.summary} />
            </span>
          </span>
          <ChevronDown aria-hidden="true" className="rm-chev" />
        </button>

        {open && (
          <div className="rm-cl-detail">
            {needs.length > 0 && (
              <p className="faint small">
                Builds on {needs.map((d) => `cluster ${d + 1}`).join(" and ")}. Do {needs.length === 1 ? "it" : "them"} first if you haven't met these ideas.
              </p>
            )}
            {c.keyIdeas.length > 0 && (
              <div className="stack tight">
                <span className="caps faint">Key ideas</span>
                <ul className="rm-ideas">
                  {c.keyIdeas.map((k, j) => (
                    <li key={j}>
                      <Tex text={k} />
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="stack tight">
              <span className="caps faint">How to approach it</span>
              <ol className="rm-steps">
                {c.approach.map((s, j) => (
                  <li key={j}>
                    <Tex text={s} />
                  </li>
                ))}
              </ol>
            </div>

            <div className="cluster rm-actions">
              {live !== null ? (
                <button className="btn" onClick={() => abort.current?.abort()}>
                  <Square aria-hidden="true" />
                  Stop
                </button>
              ) : (
                <button className="btn primary" onClick={teachMe}>
                  <GraduationCap aria-hidden="true" />
                  {c.lesson ? "Teach me again" : "Teach me this cluster"}
                </button>
              )}
              {r.docId && c.pages && (
                <button className="btn" onClick={() => openDoc(r.docId!, "read", c.pages!.from)}>
                  <BookOpen aria-hidden="true" />
                  {timed ? "Watch" : "Read"} {pageLabel}
                </button>
              )}
              {state === "todo" && (
                <button className="btn ghost" onClick={() => setState("doing")}>
                  <Play aria-hidden="true" />
                  Start
                </button>
              )}
            </div>

            {(live !== null || c.lesson) && (
              <article className="rm-lesson">
                <div className="between rm-lesson-head">
                  <p className="mono faint small">
                    LESSON {c.lessonEngine && live === null && <EngineTag engine={c.lessonEngine} />}
                  </p>
                  <FocusBar />
                </div>
                {live === "" ? <Working label="Writing the lesson" /> : live !== null ? <Markdown text={live} /> : <StepLesson id={`rm:${r.id}:${i}`} text={c.lesson ?? ""} />}
              </article>
            )}

            <div className="rm-check">
              <span className="caps faint">Checkpoint: answer from memory</span>
              <p className="rm-check-q">
                <Tex text={c.checkpoint} />
              </p>
              {answer ? (
                <p className="muted">
                  <Tex text={c.checkpointAnswer} />
                </p>
              ) : (
                <button className="btn small ghost" onClick={() => setAnswer(true)} style={{ justifySelf: "start" }}>
                  <Eye aria-hidden="true" />
                  Show the answer
                </button>
              )}
              <div className="cluster" style={{ gap: 8 }}>
                {state !== "done" ? (
                  <button className="btn small primary" onClick={() => setState("done")}>
                    <Check aria-hidden="true" />
                    I've got it: mark done
                  </button>
                ) : (
                  <button className="btn small ghost" onClick={() => setState("doing")}>
                    Mark not done
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </li>
  );
}
