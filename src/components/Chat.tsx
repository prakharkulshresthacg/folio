import { useLiveQuery } from "dexie-react-hooks";
import { ImagePlus, Plus, Send, Square, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { db, fmtCatalog, uid, type ChatMessage, type ChatThread, type DocRecord, type TutorMode } from "../lib/db";
import { ask, loadEngineDoc, type EngineDoc } from "../lib/engine";
import { Markdown } from "../lib/markdown";
import { openDoc } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";
import { truncate } from "../lib/text";
import { EngineTag, Working, confirmAction, errorText } from "./ui";

const MODES: { id: TutorMode; label: string; hint: string }[] = [
  { id: "answer", label: "Answer", hint: "Direct answers with page citations." },
  { id: "tutor", label: "Tutor", hint: "Guides you step by step instead of handing over the answer." },
  { id: "simple", label: "Simple", hint: "Plain words and an everyday analogy." },
  { id: "coach", label: "Exam coach", hint: "Answers, then shows how it would be examined." },
];

type Img = { mediaType: "image/png" | "image/jpeg" | "image/webp" | "image/gif"; data: string; url: string };

/**
 * A chat over one document (docId) or over the whole library (docId undefined).
 * `onCite` lets a document view scroll its own reader instead of navigating.
 */
export function Chat({
  docId,
  docs,
  seed,
  clearSeed,
  onCite,
  suggestions = [],
  compact = false,
}: {
  docId?: string;
  docs: DocRecord[];
  seed?: string;
  clearSeed?: () => void;
  onCite?: (docId: string, page: number) => void;
  suggestions?: string[];
  compact?: boolean;
}) {
  const settings = useSettings();
  const threads = useLiveQuery(
    () => (docId ? db.threads.where("docId").equals(docId).reverse().sortBy("updatedAt") : db.threads.filter((t) => !t.docId).reverse().sortBy("updatedAt")),
    [docId],
  );
  const [threadId, setThreadId] = useState<string | null>(null);
  const thread = threads?.find((t) => t.id === threadId) ?? (threadId === "new" ? null : threads?.[0] ?? null);
  const [mode, setMode] = useState<TutorMode>("answer");
  const [input, setInput] = useState("");
  const [images, setImages] = useState<Img[]>([]);
  const [streaming, setStreaming] = useState<{ text: string; status: string } | null>(null);
  const [err, setErr] = useState("");
  const abort = useRef<AbortController | null>(null);
  const partial = useRef("");
  const endRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (thread) setMode(thread.mode);
  }, [thread?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (seed) {
      setInput(seed);
      clearSeed?.();
      requestAnimationFrame(() => taRef.current?.focus());
    }
  }, [seed, clearSeed]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [thread?.messages.length, streaming?.text]);

  useEffect(() => () => abort.current?.abort(), []);

  const targetDocs = docId ? docs.filter((d) => d.id === docId) : docs.filter((d) => d.status === "ready");

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || streaming) return;
    setErr("");
    setInput("");
    const now = Date.now();
    const userMsg: ChatMessage = { role: "user", text: q, at: now };
    let t: ChatThread = thread ?? { id: uid(), docId, title: truncate(q, 60), mode, createdAt: now, updatedAt: now, messages: [] };
    t = { ...t, mode, updatedAt: now, messages: [...t.messages, userMsg] };
    await db.threads.put(t);
    setThreadId(t.id);
    const imgs = images;
    setImages([]);
    setStreaming({ text: "", status: "Searching your material…" });
    abort.current = new AbortController();
    partial.current = "";
    try {
      const engineDocs: EngineDoc[] = await Promise.all(targetDocs.map((d) => loadEngineDoc(d)));
      const r = await ask(
        {
          question: q,
          history: t.messages.slice(0, -1).slice(-12).map((m) => ({ role: m.role, text: m.text })),
          mode,
          docs: engineDocs,
          images: imgs.map(({ mediaType, data }) => ({ mediaType, data })),
        },
        {
          onText: (full) => {
            partial.current = full;
            setStreaming((s) => ({ text: full, status: s?.status ?? "" }));
          },
          onStatus: (status) => setStreaming((s) => ({ text: s?.text ?? "", status })),
          signal: abort.current.signal,
        },
      );
      const reply: ChatMessage = {
        role: "assistant",
        text: r.value.text + (r.note ? `\n\n_${r.note}_` : ""),
        citations: r.value.citations,
        engine: r.engine,
        at: Date.now(),
      };
      await db.threads.update(t.id, { messages: [...t.messages, reply], updatedAt: Date.now() });
    } catch (e) {
      if ((e as { kind?: string }).kind === "aborted") {
        if (partial.current)
          await db.threads.update(t.id, { messages: [...t.messages, { role: "assistant", text: partial.current + "\n\n_Stopped._", at: Date.now() }] });
      } else setErr(errorText(e));
    } finally {
      setStreaming(null);
    }
  };

  const addImages = async (files: FileList | File[]) => {
    const ok = [...files].filter((f) => /^image\/(png|jpeg|webp|gif)$/.test(f.type) && f.size < 5 * 1024 * 1024).slice(0, 4);
    const out: Img[] = [];
    for (const f of ok) {
      const buf = new Uint8Array(await f.arrayBuffer());
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      out.push({ mediaType: f.type as Img["mediaType"], data: btoa(bin), url: URL.createObjectURL(f) });
    }
    setImages((x) => [...x, ...out].slice(0, 4));
  };

  const messages = thread?.messages ?? [];
  const claude = claudeOn(settings);
  const docTitle = (id: string) => docs.find((d) => d.id === id);

  return (
    <div className={`chat ${compact ? "compact" : ""}`}>
      <div className="chat-top">
        <div className="seg" role="group" aria-label="Answer style">
          {MODES.map((m) => (
            <button key={m.id} aria-pressed={mode === m.id} onClick={() => setMode(m.id)} title={m.hint}>
              {m.label}
            </button>
          ))}
        </div>
        <div className="cluster" style={{ gap: 6 }}>
          {threads && threads.length > 0 && (
            <select
              className="select"
              style={{ minHeight: 36, width: compact ? 160 : 220 }}
              aria-label="Conversation"
              value={thread?.id ?? "new"}
              onChange={(e) => setThreadId(e.target.value)}
            >
              {threadId === "new" && <option value="new">New conversation</option>}
              {threads.map((t) => (
                <option key={t.id} value={t.id}>
                  {truncate(t.title, 40)}
                </option>
              ))}
            </select>
          )}
          <button className="icon-btn" aria-label="New conversation" title="New conversation" onClick={() => setThreadId("new")}>
            <Plus />
          </button>
          {thread && (
            <button
              className="icon-btn"
              aria-label="Delete this conversation"
              title="Delete conversation"
              onClick={async () => {
                if (await confirmAction("Delete this conversation?", "Its messages will be removed. Your documents are not affected.")) {
                  await db.threads.delete(thread.id);
                  setThreadId(null);
                }
              }}
            >
              <Trash2 />
            </button>
          )}
        </div>
      </div>

      <div className="chat-log" aria-live="polite">
        {!messages.length && !streaming && (
          <div className="chat-empty stack tight">
            <p className="muted">
              {docId
                ? "Ask anything about this document. Answers quote the pages they come from; click a number to see the page."
                : `Ask across ${targetDocs.length} document${targetDocs.length === 1 ? "" : "s"} in your library. Answers cite the document and page.`}
            </p>
            {suggestions.length > 0 && (
              <ul className="suggest" role="list">
                {suggestions.slice(0, 4).map((s) => (
                  <li key={s}>
                    <button className="row-btn" onClick={() => send(s)}>
                      {s}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>
            {m.role === "user" ? (
              <p className="msg-user">{m.text}</p>
            ) : (
              <>
                <Markdown
                  text={m.text}
                  onCite={(n) => {
                    const c = m.citations?.[n - 1];
                    if (!c) return;
                    if (onCite) onCite(c.docId, c.page);
                    else openDoc(c.docId, "read", c.page);
                  }}
                />
                {m.citations && m.citations.length > 0 && (
                  <ol className="sources">
                    {m.citations.map((c, k) => {
                      const d = docTitle(c.docId);
                      return (
                        <li key={k}>
                          <button
                            className="source"
                            onClick={() => (onCite ? onCite(c.docId, c.page) : openDoc(c.docId, "read", c.page))}
                            aria-label={`Source ${k + 1}: page ${c.page}${d ? ` of ${d.title}` : ""}`}
                          >
                            <span className="cite" aria-hidden="true">
                              {k + 1}
                            </span>
                            <span className="mono faint">
                              {!docId && d ? `${fmtCatalog(d.catalog)} · ` : ""}p.{c.page}
                            </span>
                            <span className="source-quote">“{truncate(c.quote, 160)}”</span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                )}
                {m.engine && (
                  <div className="msg-meta">
                    <EngineTag engine={m.engine} />
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {streaming && (
          <div className="msg assistant">
            {streaming.text ? <Markdown text={streaming.text} /> : <Working label="Answering" status={streaming.status} />}
          </div>
        )}
        {err && <div className="note error">{err}</div>}
        <div ref={endRef} />
      </div>

      <form
        className="chat-input"
        onSubmit={(e) => {
          e.preventDefault();
          send(input);
        }}
        onDragOver={(e) => claude && e.preventDefault()}
        onDrop={(e) => {
          if (!claude) return;
          e.preventDefault();
          addImages(e.dataTransfer.files);
        }}
      >
        {images.length > 0 && (
          <div className="chat-images">
            {images.map((im, i) => (
              <span key={i} className="chat-img">
                <img src={im.url} alt={`Attached image ${i + 1}`} />
                <button type="button" className="icon-btn" aria-label="Remove image" onClick={() => setImages((x) => x.filter((_, k) => k !== i))}>
                  <X />
                </button>
              </span>
            ))}
          </div>
        )}
        <label className="sr-only" htmlFor={`chat-in-${docId ?? "all"}`}>
          Your question
        </label>
        <textarea
          id={`chat-in-${docId ?? "all"}`}
          ref={taRef}
          className="textarea"
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onPaste={(e) => {
            if (claude && e.clipboardData.files.length) {
              e.preventDefault();
              addImages(e.clipboardData.files);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send(input);
            }
          }}
          placeholder={mode === "tutor" ? "What are you stuck on?" : "Ask a question about your material"}
        />
        <div className="chat-actions">
          <span className="mono faint">{claude ? "Enter to send · Shift+Enter new line · paste or drop images" : "Enter to send · offline answers quote your pages"}</span>
          <span className="cluster" style={{ gap: 6 }}>
            {claude && (
              <>
                <button type="button" className="icon-btn" aria-label="Attach an image" title="Attach a photo of a problem or diagram" onClick={() => fileRef.current?.click()}>
                  <ImagePlus />
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  multiple
                  hidden
                  onChange={(e) => {
                    if (e.target.files) addImages(e.target.files);
                    e.target.value = "";
                  }}
                />
              </>
            )}
            {streaming ? (
              <button type="button" className="btn small" onClick={() => abort.current?.abort()}>
                <Square aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button type="submit" className="btn small primary" disabled={!input.trim() || !targetDocs.length}>
                <Send aria-hidden="true" />
                Ask
              </button>
            )}
          </span>
        </div>
      </form>
    </div>
  );
}
