import { ArrowDown, ArrowUp, Camera, ScanText, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { addPhotoNotes } from "../lib/ingest";
import { OCR_LANGS, preparePhoto, readPhoto, type Photo } from "../lib/ocr";
import { claudeOn, useSettings } from "../lib/settings";
import { EngineTag, Note, errorText, toast } from "./ui";

interface Page {
  photo: Photo;
  text: string;
  state: "waiting" | "reading" | "done" | "error";
  progress: number;
  engine?: "claude" | "offline";
  note?: string;
}

/** Photos of handwritten or printed notes become a document, one page per photo. */
export function PhotoNotes({ courseId, onAdded }: { courseId?: string; onAdded: (docId: string) => void | Promise<void> }) {
  const settings = useSettings();
  const ai = claudeOn(settings);
  const [pages, setPages] = useState<Page[]>([]);
  const [title, setTitle] = useState("");
  const [lang, setLang] = useState("eng");
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);

  // Free the preview images when the photos go away.
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const add = async (files: FileList | File[]) => {
    const imgs = [...files].filter((f) => f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name));
    if (!imgs.length) return toast("Choose photos (JPEG, PNG or WebP).");
    for (const f of imgs) {
      try {
        const photo = await preparePhoto(f);
        urls.current.push(photo.url);
        setPages((p) => [...p, { photo, text: "", state: "waiting", progress: 0 }]);
      } catch (e) {
        toast(errorText(e), { kind: "error" });
      }
    }
  };

  const patch = (id: string, change: Partial<Page>) => setPages((ps) => ps.map((p) => (p.photo.id === id ? { ...p, ...change } : p)));

  const readAll = async () => {
    setReading(true);
    stop.current = new AbortController();
    for (const p of pages) {
      if (p.state === "done") continue;
      if (stop.current.signal.aborted) break;
      patch(p.photo.id, { state: "reading", progress: 0 });
      try {
        const r = await readPhoto(p.photo, lang, (progress) => patch(p.photo.id, { progress }), stop.current.signal);
        patch(p.photo.id, { state: "done", text: r.text, engine: r.engine, note: r.note, progress: 1 });
      } catch (e) {
        if ((e as { kind?: string }).kind === "aborted") {
          patch(p.photo.id, { state: "waiting" });
          break;
        }
        patch(p.photo.id, { state: "error", note: errorText(e) });
      }
    }
    setReading(false);
  };

  const move = (i: number, d: -1 | 1) =>
    setPages((ps) => {
      const j = i + d;
      if (j < 0 || j >= ps.length) return ps;
      const next = [...ps];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  const save = async () => {
    setSaving(true);
    try {
      const id = await addPhotoNotes({ title: title || `Photo notes, ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "short" })}`, pages: pages.map((p) => p.text), courseId });
      await onAdded(id);
    } catch (e) {
      toast(errorText(e), { kind: "error" });
    } finally {
      setSaving(false);
    }
  };

  const done = pages.filter((p) => p.state === "done" && p.text.trim()).length;
  const waiting = pages.some((p) => p.state === "waiting" || p.state === "error");

  return (
    <div className="photo-notes stack">
      <div
        className={`drop photo-drop ${over ? "over" : ""}`}
        onDragOver={(e: DragEvent) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e: DragEvent) => {
          e.preventDefault();
          setOver(false);
          void add(e.dataTransfer.files);
        }}
      >
        <Camera aria-hidden="true" />
        <p>
          <b>Take or choose photos of your notes.</b> Each photo becomes one page, in this order.
        </p>
        <button className="btn" onClick={() => input.current?.click()}>
          Choose photos
        </button>
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) void add(e.target.files);
            e.target.value = "";
          }}
        />
        <span className="hint mono">
          {ai ? "Claude reads handwriting, formulas and diagrams." : "Read on this device: best with printed or neat handwriting. Add a Claude key in Settings for messy handwriting."}
        </span>
      </div>

      {pages.length > 0 && (
        <>
          <div className="photo-bar">
            <label className="field" style={{ flex: "1 1 260px" }}>
              <span className="caps">Title</span>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Organic chemistry, lecture 4" />
            </label>
            {!ai && (
              <label className="field">
                <span className="caps">Language</span>
                <select className="select" value={lang} onChange={(e) => setLang(e.target.value)} disabled={reading}>
                  {OCR_LANGS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="cluster photo-actions">
              {waiting && (
                <button className="btn primary" onClick={readAll} disabled={reading}>
                  <ScanText aria-hidden="true" />
                  {reading ? "Reading…" : `Read ${pages.filter((p) => p.state !== "done").length} photo${pages.filter((p) => p.state !== "done").length === 1 ? "" : "s"}`}
                </button>
              )}
              {reading && (
                <button className="btn small ghost" onClick={() => stop.current?.abort()}>
                  Stop
                </button>
              )}
              {!waiting && !reading && (
                <button className="btn primary" onClick={save} disabled={saving || !done}>
                  {saving ? "Adding…" : `Add ${done} page${done === 1 ? "" : "s"} to library`}
                </button>
              )}
            </div>
          </div>

          <ol className="photo-pages">
            {pages.map((p, i) => (
              <li key={p.photo.id} className="photo-page">
                <figure className="photo-thumb">
                  <img src={p.photo.url} alt={`Photo ${i + 1}: ${p.photo.name}`} />
                  <figcaption className="cluster">
                    <span className="mono">p.{i + 1}</span>
                    <span className="grow" />
                    <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0 || reading} aria-label={`Move photo ${i + 1} up`}>
                      <ArrowUp />
                    </button>
                    <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === pages.length - 1 || reading} aria-label={`Move photo ${i + 1} down`}>
                      <ArrowDown />
                    </button>
                    <button
                      className="icon-btn"
                      onClick={() => setPages((ps) => ps.filter((x) => x.photo.id !== p.photo.id))}
                      disabled={reading}
                      aria-label={`Remove photo ${i + 1}`}
                    >
                      <Trash2 />
                    </button>
                  </figcaption>
                </figure>
                <div className="photo-text stack tight">
                  {p.state === "waiting" && <p className="muted small">Waiting to be read.</p>}
                  {p.state === "reading" && (
                    <div className="stack tight" role="status">
                      <span className="mono small">{ai ? "Claude is reading this page…" : `Reading on this device… ${Math.round(p.progress * 100)}%`}</span>
                      {!ai && (
                        <span className="photo-progress" aria-hidden="true">
                          <i style={{ width: `${Math.round(p.progress * 100)}%` }} />
                        </span>
                      )}
                    </div>
                  )}
                  {p.state === "error" && <Note kind="error">{p.note}</Note>}
                  {p.state === "done" && (
                    <>
                      <div className="cluster" style={{ gap: 8 }}>
                        {p.engine && <EngineTag engine={p.engine} />}
                        <span className="mono faint small">Check and fix anything it misread.</span>
                      </div>
                      {p.note && <Note kind="warn">{p.note}</Note>}
                      <textarea
                        className="textarea"
                        value={p.text}
                        onChange={(e) => patch(p.photo.id, { text: e.target.value })}
                        aria-label={`Text of photo ${i + 1}`}
                        placeholder="No text found on this photo. Type it in, or remove the photo."
                      />
                    </>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}
