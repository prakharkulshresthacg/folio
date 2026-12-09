import { BookOpenText, Copy, Layers, MessageSquareText, Sparkles, X } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { EngineTag, Note, Working, toast } from "../components/ui";
import { addCards } from "../lib/cards";
import { db, fmtCatalog } from "../lib/db";
import { explainSelection } from "../lib/engine";
import { useDoc, useMedia } from "../lib/hooks";
import { Markdown } from "../lib/markdown";
import { href, useRoute } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";
import { Reader, type ReaderHandle } from "./doc/Reader";
import { useEngineDoc, type ToolProps } from "./doc/shared";

const Breakdown = lazy(() => import("./doc/Breakdown"));
const AskTab = lazy(() => import("./doc/AskTab"));
const CardsTab = lazy(() => import("./doc/CardsTab"));
const QuizTab = lazy(() => import("./doc/QuizTab"));
const NotesTab = lazy(() => import("./doc/NotesTab"));
const SheetTab = lazy(() => import("./doc/SheetTab"));
const ListenTab = lazy(() => import("./doc/ListenTab"));
const TeachTab = lazy(() => import("./doc/TeachTab"));

type Tool = "breakdown" | "ask" | "cards" | "quiz" | "notes" | "map" | "listen" | "teach";

const TOOLS: { id: Tool; label: string; C: ComponentType<ToolProps> }[] = [
  { id: "breakdown", label: "Breakdown", C: Breakdown },
  { id: "ask", label: "Ask", C: AskTab },
  { id: "cards", label: "Cards", C: CardsTab },
  { id: "quiz", label: "Quiz", C: QuizTab },
  { id: "notes", label: "Notes", C: NotesTab },
  { id: "map", label: "Sheet + Map", C: SheetTab },
  { id: "listen", label: "Listen", C: ListenTab },
  { id: "teach", label: "Teach back", C: TeachTab },
];

export default function DocView() {
  const route = useRoute();
  const id = route.parts[0];
  const tab = route.parts[1] ?? "read";
  const doc = useDoc(id);
  const engineDoc = useEngineDoc(doc);
  const settings = useSettings();
  const wide = useMedia("(min-width: 1101px)");
  const reader = useRef<ReaderHandle>(null);
  const [lastTool, setLastTool] = useState<Tool>("breakdown");
  const [askSeed, setAskSeed] = useState<string | undefined>();
  const [sel, setSel] = useState<{ text: string; page?: number; rect: DOMRect } | null>(null);
  const tool: Tool = (TOOLS.some((t) => t.id === tab) ? tab : lastTool) as Tool;

  useEffect(() => {
    if (TOOLS.some((t) => t.id === tab)) setLastTool(tab as Tool);
  }, [tab]);

  useEffect(() => {
    if (doc) db.docs.update(doc.id, { openedAt: Date.now() });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc?.id]);

  const goPage = useCallback(
    (p: number) => {
      if (!wide && tab !== "read") location.hash = `${href("doc", id, "read")}?page=${p}`;
      else reader.current?.goPage(p);
    },
    [wide, tab, id],
  );

  // Citation clicks and palette results arrive as ?page= or as an event.
  const qPage = Number(route.query.get("page")) || 0;
  useEffect(() => {
    if (qPage) {
      const t = window.setTimeout(() => reader.current?.goPage(qPage), 60);
      return () => window.clearTimeout(t);
    }
  }, [qPage]);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<{ id: string; page?: number }>).detail;
      if (d.id === id && d.page) reader.current?.goPage(d.page);
    };
    window.addEventListener("folio:goto-page", on);
    return () => window.removeEventListener("folio:goto-page", on);
  }, [id]);

  if (doc === undefined) return <Working label="Opening document" />;
  if (doc === null)
    return (
      <div className="view">
        <div className="empty">
          <h1 className="title">Not in your library</h1>
          <p>This document was deleted or never existed in this browser.</p>
          <a className="btn" href={href("library")}>
            Back to Library
          </a>
        </div>
      </div>
    );

  const Active = TOOLS.find((t) => t.id === tool)!.C;
  const showReader = wide || tab === "read";
  const showTool = wide || tab !== "read";

  return (
    <div className="docview">
      <header className="doc-head">
        <div className="doc-ident">
          <span className="doc-cat display">{fmtCatalog(doc.catalog)}</span>
          <div className="doc-ident-text">
            <label className="sr-only" htmlFor="doc-title">
              Title
            </label>
            <input
              id="doc-title"
              className="doc-title"
              defaultValue={doc.title}
              key={doc.title}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v && v !== doc.title) db.docs.update(doc.id, { title: v });
                else e.target.value = doc.title;
              }}
              onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            />
            <span className="mono faint">
              {doc.kind === "pdf" ? "PDF" : doc.origin === "recording" ? "Recording" : doc.origin === "photo" ? "Photo notes" : doc.origin === "youtube" ? "YouTube video" : doc.origin === "repo" ? "Code repository" : doc.origin === "focus" ? "Focus file" : "Text"} · {doc.pageCount} page{doc.pageCount === 1 ? "" : "s"} · {doc.wordCount.toLocaleString()} words
              {doc.sample ? " · Sample written for Folio" : ""}
            </span>
          </div>
        </div>
        <div className="doc-head-right">
          {doc.kind === "pdf" && (
            <label className="check" title="Send the real PDF pages, with figures and equations as images, to Claude instead of extracted text.">
              <input
                type="checkbox"
                checked={!!doc.visualMode}
                disabled={!claudeOn(settings)}
                onChange={(e) => db.docs.update(doc.id, { visualMode: e.target.checked })}
              />
              <span className="caps">Visual mode</span>
            </label>
          )}
          <EngineTag engine={claudeOn(settings) ? "claude" : "offline"} />
        </div>
        <nav className="seg doc-tabs" aria-label="Document tools">
          {!wide && (
            <a href={href("doc", id, "read")} aria-current={tab === "read" ? "page" : undefined}>
              <BookOpenText aria-hidden="true" />
              Read
            </a>
          )}
          {TOOLS.map((t) => (
            <a key={t.id} href={href("doc", id, t.id)} aria-current={showTool && tool === t.id && (wide || tab !== "read") ? "page" : undefined}>
              {t.label}
            </a>
          ))}
        </nav>
      </header>

      {doc.status === "processing" && (
        <div className="doc-status">
          <Working label="Reading pages" />
        </div>
      )}
      {doc.status === "error" && (
        <div className="doc-status">
          <Note kind="error">{doc.error ?? "Folio could not read this file."}</Note>
        </div>
      )}
      {doc.status === "ready" && doc.error && (
        <div className="doc-status">
          <Note kind="warn">{doc.error}</Note>
        </div>
      )}

      {doc.status === "ready" && (
        <div className={`doc-body ${showReader && showTool ? "split" : ""}`}>
          {showReader && <Reader ref={reader} doc={doc} onSelection={setSel} />}
          {showTool && (
            <section className="tool" aria-label={TOOLS.find((t) => t.id === tool)!.label}>
              <Suspense fallback={<Working label="Opening" />}>
                <Active
                  doc={doc}
                  engineDoc={engineDoc}
                  goPage={goPage}
                  askSeed={tool === "ask" ? askSeed : undefined}
                  clearSeed={() => setAskSeed(undefined)}
                  onAsk={(q) => {
                    setAskSeed(q);
                    location.hash = href("doc", id, "ask");
                  }}
                />
              </Suspense>
            </section>
          )}
        </div>
      )}

      {sel && (
        <SelectionPop
          sel={sel}
          onClose={() => {
            setSel(null);
            window.getSelection()?.removeAllRanges();
          }}
          onAsk={(q) => {
            setAskSeed(q);
            setSel(null);
            location.hash = href("doc", id, "ask");
          }}
          docId={doc.id}
          engineDoc={engineDoc}
        />
      )}
    </div>
  );
}

function SelectionPop({
  sel,
  onClose,
  onAsk,
  docId,
  engineDoc,
}: {
  sel: { text: string; page?: number; rect: DOMRect };
  onClose: () => void;
  onAsk: (q: string) => void;
  docId: string;
  engineDoc: ToolProps["engineDoc"];
}) {
  const [mode, setMode] = useState<"menu" | "explain" | "card">("menu");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [front, setFront] = useState("");
  const [back, setBack] = useState(sel.text);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const abort = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    const w = box.current?.offsetWidth ?? 320;
    const h = box.current?.offsetHeight ?? 48;
    const left = Math.max(12, Math.min(window.innerWidth - w - 12, sel.rect.left + sel.rect.width / 2 - w / 2));
    let top = sel.rect.top - h - 10;
    if (top < 76) top = Math.min(window.innerHeight - h - 12, sel.rect.bottom + 10);
    setPos({ left, top });
  }, [sel, mode, out]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      abort.current?.abort();
    };
  }, [onClose]);

  const explain = async () => {
    if (!engineDoc) return;
    setMode("explain");
    setBusy(true);
    setOut("");
    abort.current = new AbortController();
    try {
      const r = await explainSelection(engineDoc, sel.text, sel.page, { onText: setOut, signal: abort.current.signal });
      setOut(r.value + (r.note ? `\n\n_${r.note}_` : ""));
    } catch {
      /* stopped */
    } finally {
      setBusy(false);
    }
  };

  const saveCard = async () => {
    if (!front.trim() || !back.trim()) return;
    const added = await addCards(docId, [{ kind: /\{\{[^}]+\}\}/.test(front) ? "cloze" : "basic", front: front.trim(), back: back.trim(), page: sel.page }], "manual");
    toast(added ? "Card added. It joins your next review." : "This document already has a card with that front.");
    onClose();
  };

  return (
    <div
      ref={box}
      className={`sel-pop ${mode !== "menu" ? "open" : ""}`}
      style={{ left: pos.left, top: pos.top }}
      role="dialog"
      aria-label="Selected text"
      onMouseDown={(e) => e.stopPropagation()}
    >
      {mode === "menu" && (
        <div className="sel-menu">
          <button className="btn small ghost" onClick={explain} disabled={!engineDoc}>
            <Sparkles aria-hidden="true" />
            Explain
          </button>
          <button
            className="btn small ghost"
            onClick={() => {
              setFront(sel.text.split(/\s+/).length <= 6 ? `What is ${sel.text.replace(/[.:;,]$/, "")}?` : "");
              setBack(sel.text);
              setMode("card");
            }}
          >
            <Layers aria-hidden="true" />
            Make card
          </button>
          <button className="btn small ghost" onClick={() => onAsk(`Explain this passage${sel.page ? ` from page ${sel.page}` : ""}: “${sel.text}”`)}>
            <MessageSquareText aria-hidden="true" />
            Ask
          </button>
          <button
            className="icon-btn"
            aria-label="Copy"
            onClick={() => {
              navigator.clipboard?.writeText(sel.text).then(() => toast("Copied."));
            }}
          >
            <Copy />
          </button>
        </div>
      )}
      {mode === "explain" && (
        <div className="sel-panel">
          <div className="between">
            <span className="caps">Explanation{sel.page ? ` · p.${sel.page}` : ""}</span>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X />
            </button>
          </div>
          {busy && !out && <Working label="Explaining" />}
          {out && <Markdown text={out} />}
        </div>
      )}
      {mode === "card" && (
        <form
          className="sel-panel"
          onSubmit={(e) => {
            e.preventDefault();
            saveCard();
          }}
        >
          <div className="between">
            <span className="caps">New card{sel.page ? ` · p.${sel.page}` : ""}</span>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              <X />
            </button>
          </div>
          <label className="field">
            <span className="caps">Front</span>
            <input className="input" autoFocus value={front} onChange={(e) => setFront(e.target.value)} placeholder="A question, or a sentence with a {{blank}}" />
          </label>
          <label className="field">
            <span className="caps">Back</span>
            <textarea className="textarea" style={{ minHeight: 80 }} value={back} onChange={(e) => setBack(e.target.value)} />
          </label>
          <button className="btn primary small" type="submit" disabled={!front.trim() || !back.trim()}>
            Save card
          </button>
        </form>
      )}
    </div>
  );
}
