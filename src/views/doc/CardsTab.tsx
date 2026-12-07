import { Download, Pause, Pencil, Play, Plus, Sparkles, Trash2 } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { EngineTag, Note, StateStrip, Working, confirmAction, download, errorText, toast } from "../../components/ui";
import { addCards, cardsToCsv, cardsToTsv } from "../../lib/cards";
import { db, fmtCardNum, type Card } from "../../lib/db";
import { makeCards, type PageRange } from "../../lib/engine";
import { useCards, useNow } from "../../lib/hooks";
import { Cloze } from "../../lib/markdown";
import { go } from "../../lib/router";
import { MEMORY_LABEL, isDue, memoryClass } from "../../lib/srs";
import { memoryCounts } from "../../lib/stats";
import { PageLink, RangePicker, type ToolProps } from "./shared";
import { Tex } from "../../lib/math";

export default function CardsTab({ doc, engineDoc, goPage }: ToolProps) {
  const cards = useCards(doc.id);
  const now = useNow();
  const sorted = useMemo(() => [...cards].sort((a, b) => a.num - b.num), [cards]);
  const [range, setRange] = useState<PageRange>({ from: 1, to: doc.pageCount });
  const [count, setCount] = useState(20);
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<"all" | "due" | "shaky" | "suspended">("all");
  const abort = useRef<AbortController | null>(null);
  const due = cards.filter((c) => isDue(c, now)).length;

  const generate = async () => {
    if (!engineDoc) return;
    setBusy(true);
    setErr("");
    setNote("");
    abort.current = new AbortController();
    try {
      const r = await makeCards(engineDoc, { range, count, focus: focus.trim() || undefined }, { onStatus: setStatus, signal: abort.current.signal });
      const added = await addCards(doc.id, r.value, r.engine);
      setNote(r.note ?? "");
      toast(added ? `${added} new card${added === 1 ? "" : "s"} added.` : "No new cards: these pages are already covered. Try another range or a focus.");
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  const shown = sorted.filter((c) =>
    filter === "all" ? true : filter === "due" ? isDue(c, now) : filter === "shaky" ? memoryClass(c, now) === "shaky" : !!c.suspended,
  );

  return (
    <div className="stack loose">
      <section className="stack" aria-labelledby="gen-head">
        <h2 id="gen-head" className="title tool-title">
          Flashcards
        </h2>
        <div className="gen-grid">
          <RangePicker pageCount={doc.pageCount} value={range} onChange={setRange} />
          <label className="field">
            <span className="caps faint">How many</span>
            <select className="select" style={{ minHeight: 32 }} value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {[10, 20, 30, 50].map((n) => (
                <option key={n} value={n}>
                  {n} cards
                </option>
              ))}
            </select>
          </label>
          <label className="field" style={{ gridColumn: "1 / -1" }}>
            <span className="caps faint">Focus (optional)</span>
            <input className="input" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. formulas, chapter 3 definitions, the Krebs cycle" />
          </label>
        </div>
        {busy ? (
          <div className="stack tight">
            <Working label="Writing cards" status={status} />
            <button className="btn small" style={{ justifySelf: "start" }} onClick={() => abort.current?.abort()}>
              Stop
            </button>
          </div>
        ) : (
          <div className="cluster">
            <button className="btn primary" onClick={generate} disabled={!engineDoc}>
              <Sparkles aria-hidden="true" />
              Make {count} cards
            </button>
            <button className="btn" onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
              <Plus aria-hidden="true" />
              Write one
            </button>
          </div>
        )}
        {err && <Note kind="error">{err}</Note>}
        {note && <Note kind="warn">{note}</Note>}
        {adding && <CardForm onDone={() => setAdding(false)} docId={doc.id} />}
      </section>

      <section className="stack" aria-labelledby="deck-head">
        <div className="between">
          <h2 id="deck-head" className="caps rule-head" style={{ flex: 1 }}>
            Deck
            <span className="aside mono">{cards.length}</span>
          </h2>
        </div>
        {cards.length > 0 ? (
          <>
            <StateStrip counts={memoryCounts(cards, now)} />
            <div className="cluster between">
              <div className="seg" role="group" aria-label="Show">
                {(["all", "due", "shaky", "suspended"] as const).map((f) => (
                  <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>
                    {f === "all" ? `All ${cards.length}` : f === "due" ? `Due ${due}` : f === "shaky" ? "Shaky" : "Paused"}
                  </button>
                ))}
              </div>
              <div className="cluster" style={{ gap: 6 }}>
                <button className="btn small primary" onClick={() => go("review", doc.id)} disabled={!cards.some((c) => !c.suspended)}>
                  <Play aria-hidden="true" />
                  Review this deck
                </button>
                <button
                  className="btn small"
                  title="Tab-separated: in Anki use File > Import, Basic or Cloze note type"
                  onClick={() => download(`${doc.title} - Anki.txt`, new Blob([cardsToTsv(sorted)], { type: "text/plain" }))}
                >
                  <Download aria-hidden="true" />
                  Anki
                </button>
                <button className="btn small" onClick={() => download(`${doc.title} - cards.csv`, new Blob([cardsToCsv(sorted, new Map([[doc.id, doc]]))], { type: "text/csv" }))}>
                  <Download aria-hidden="true" />
                  CSV
                </button>
              </div>
            </div>
            <ul className="card-list" role="list">
              {shown.map((c) => (
                <CardRow key={c.id} card={c} catalog={doc.catalog} goPage={goPage} now={now} />
              ))}
              {!shown.length && <li className="muted">No cards in this view.</li>}
            </ul>
          </>
        ) : (
          <p className="muted">No cards yet. Make a set from any page range, or select text in the reader and choose Make card.</p>
        )}
      </section>
    </div>
  );
}

function CardRow({ card, catalog, goPage, now }: { card: Card; catalog: number; goPage: (p: number) => void; now: number }) {
  const [editing, setEditing] = useState(false);
  const mc = memoryClass(card, now);
  if (editing) return <CardForm card={card} docId={card.docId} onDone={() => setEditing(false)} />;
  return (
    <li className={`card-row ${card.suspended ? "paused" : ""}`}>
      <div className="card-row-head">
        <span className="cat">{fmtCardNum(catalog, card.num)}</span>
        <span className="mem-label mono">
          <i className={`mem-dot ${mc}`} aria-hidden="true" />
          {card.suspended ? "Paused" : MEMORY_LABEL[mc]}
        </span>
        <PageLink page={card.page} goPage={goPage} />
        <span className="grow" />
        <EngineTag engine={card.source} />
        <button className="icon-btn" aria-label="Edit card" onClick={() => setEditing(true)}>
          <Pencil />
        </button>
        <button className="icon-btn" aria-label={card.suspended ? "Resume card" : "Pause card"} title={card.suspended ? "Resume" : "Pause: leave out of reviews"} onClick={() => db.cards.update(card.id, { suspended: !card.suspended })}>
          {card.suspended ? <Play /> : <Pause />}
        </button>
        <button
          className="icon-btn"
          aria-label="Delete card"
          onClick={async () => {
            if (await confirmAction("Delete this card?", "Its review history goes with it.")) await db.cards.delete(card.id);
          }}
        >
          <Trash2 />
        </button>
      </div>
      <p className="card-front">{card.kind === "cloze" ? <Cloze text={card.front} reveal /> : <Tex text={card.front} />}</p>
      {card.kind === "basic" && <p className="card-back muted"><Tex text={card.back} /></p>}
    </li>
  );
}

function CardForm({ card, docId, onDone }: { card?: Card; docId?: string; onDone: () => void }) {
  const [front, setFront] = useState(card?.front ?? "");
  const [back, setBack] = useState(card?.back ?? "");
  const cloze = /\{\{[^}]+\}\}/.test(front);
  return (
    <form
      className="card-form stack tight"
      onSubmit={async (e) => {
        e.preventDefault();
        const f = front.trim();
        const b = back.trim() || (cloze ? (f.match(/\{\{([^}]+)\}\}/)?.[1] ?? "") : "");
        if (!f || !b) return;
        if (card) await db.cards.update(card.id, { front: f, back: b, kind: cloze ? "cloze" : "basic" });
        else {
          const n = await addCards(docId, [{ kind: cloze ? "cloze" : "basic", front: f, back: b }], "manual");
          if (!n) toast("A card with that front already exists.");
        }
        onDone();
      }}
    >
      <label className="field">
        <span className="caps">Front</span>
        <textarea className="textarea" style={{ minHeight: 70 }} value={front} onChange={(e) => setFront(e.target.value)} placeholder="A question. For a cloze card, wrap the hidden part in {{double braces}}." autoFocus />
      </label>
      <label className="field">
        <span className="caps">{cloze ? "Back (optional for cloze)" : "Back"}</span>
        <textarea className="textarea" style={{ minHeight: 70 }} value={back} onChange={(e) => setBack(e.target.value)} />
      </label>
      <div className="cluster">
        <button className="btn small primary" type="submit" disabled={!front.trim() || (!back.trim() && !cloze)}>
          {card ? "Save" : "Add card"}
        </button>
        <button className="btn small" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
