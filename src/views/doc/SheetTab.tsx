import { useLiveQuery } from "dexie-react-hooks";
import { Copy, Network, Printer, ScrollText, Sparkles } from "lucide-react";
import { lazy, Suspense, useRef, useState } from "react";
import { EngineTag, Note, Working, errorText, toast } from "../../components/ui";
import { db, fmtCatalog, type CheatSheetRecord } from "../../lib/db";
import { makeMap, makeSheet } from "../../lib/engine";
import { award } from "../../lib/game";
import { Tex } from "../../lib/math";
import type { ToolProps } from "./shared";

const MapTab = lazy(() => import("./MapTab"));

type Build = "both" | "sheet" | "map";
type View = "sheet" | "map";

const CHOICES: { id: Build; label: string }[] = [
  { id: "both", label: "Both" },
  { id: "sheet", label: "Cheat sheet" },
  { id: "map", label: "Mind map" },
];

/** One-page cheat sheet and mind map, built together or one at a time. */
export default function SheetTab(props: ToolProps) {
  const { doc, engineDoc } = props;
  const sheet = useLiveQuery(async () => (await db.sheets.get(doc.id)) ?? null, [doc.id]);
  const map = useLiveQuery(async () => (await db.maps.get(doc.id)) ?? null, [doc.id]);
  const [choice, setChoice] = useState<Build>("both");
  const [view, setView] = useState<View>("sheet");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const abort = useRef<AbortController | null>(null);

  const build = async () => {
    if (!engineDoc) return;
    setBusy(true);
    setErr("");
    setNote("");
    abort.current = new AbortController();
    const h = { onStatus: setStatus, signal: abort.current.signal };
    try {
      const [s, m] = await Promise.all([
        choice !== "map" ? makeSheet(engineDoc, h) : null,
        choice !== "sheet" ? makeMap(engineDoc, h) : null,
      ]);
      if (s) await db.sheets.put({ docId: doc.id, ...s.value, source: s.engine, createdAt: Date.now() });
      if (m) await db.maps.put({ docId: doc.id, root: m.value, source: m.engine, createdAt: Date.now() });
      setNote(s?.note ?? m?.note ?? "");
      setView(choice === "map" ? "map" : "sheet");
      award(choice === "both" ? 10 : 5, "read");
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  if (sheet === undefined || map === undefined) return <Working label="Loading" />;
  const has = { sheet: !!sheet, map: !!map };
  const buildLabel = choice === "both" ? (has.sheet || has.map ? "Rebuild both" : "Build both") : choice === "sheet" ? (has.sheet ? "Rebuild cheat sheet" : "Build cheat sheet") : has.map ? "Redraw mind map" : "Draw mind map";

  return (
    <div className="stack">
      <div className="between tool-head">
        <h2 className="title tool-title">Cheat sheet + mind map</h2>
        {(has.sheet || has.map) && (
          <div className="seg" role="tablist" aria-label="Show">
            <button role="tab" aria-selected={view === "sheet"} onClick={() => setView("sheet")}>
              <ScrollText aria-hidden="true" />
              Cheat sheet
            </button>
            <button role="tab" aria-selected={view === "map"} onClick={() => setView("map")}>
              <Network aria-hidden="true" />
              Mind map
            </button>
          </div>
        )}
      </div>

      <div className="sheet-build">
        <div className="seg" role="group" aria-label="What to build">
          {CHOICES.map((c) => (
            <button key={c.id} aria-pressed={choice === c.id} onClick={() => setChoice(c.id)}>
              {c.label}
            </button>
          ))}
        </div>
        <button className="btn primary" onClick={build} disabled={busy || !engineDoc}>
          <Sparkles aria-hidden="true" />
          {busy ? "Building…" : buildLabel}
        </button>
        {busy && (
          <button className="btn small ghost" onClick={() => abort.current?.abort()}>
            Stop
          </button>
        )}
      </div>

      {busy && <Working label={choice === "both" ? "Writing the sheet and drawing the map" : choice === "sheet" ? "Writing the cheat sheet" : "Drawing the map"} status={status} />}
      {err && <Note kind="error">{err}</Note>}
      {note && <Note kind="warn">{note}</Note>}

      {!busy && !has.sheet && !has.map && (
        <p className="muted measure">
          The whole document on one printable page (key ideas, terms, formulas, traps and a self-test), plus a mind map of how its topics connect. Pick one or build both at once.
        </p>
      )}

      {view === "sheet" && sheet && <SheetView sheet={sheet} title={doc.title} catalog={fmtCatalog(doc.catalog)} goPage={props.goPage} />}
      {view === "sheet" && !sheet && has.map && !busy && <p className="muted">No cheat sheet yet. Choose Cheat sheet above and build it.</p>}
      {view === "map" && (
        <Suspense fallback={<Working label="Opening" />}>
          <MapTab {...props} />
        </Suspense>
      )}
    </div>
  );
}

function sheetText(s: CheatSheetRecord, title: string): string {
  const out: string[] = [`# ${title}`, "", `**Core idea:** ${s.core}`, ""];
  for (const b of s.blocks) out.push(`## ${b.title}`, ...b.lines.map((l) => `- ${l}`), "");
  if (s.terms.length) out.push("## Key terms", ...s.terms.map((t) => `- **${t.term}**: ${t.def}`), "");
  if (s.formulas.length) out.push("## Formulas", ...s.formulas.map((f) => `- ${f.expr}${f.note ? ` (${f.note})` : ""}`), "");
  if (s.traps.length) out.push("## Watch out", ...s.traps.map((t) => `- ${t}`), "");
  if (s.recall.length) out.push("## Test yourself", ...s.recall.map((q, i) => `${i + 1}. ${q}`));
  return out.join("\n");
}

function SheetView({ sheet, title, catalog, goPage }: { sheet: CheatSheetRecord; title: string; catalog: string; goPage: (p: number) => void }) {
  const Pg = ({ p }: { p?: number }) =>
    p ? (
      <button className="sheet-pg mono" onClick={() => goPage(p)} aria-label={`Read page ${p}`}>
        p.{p}
      </button>
    ) : null;

  const print = () => {
    document.documentElement.classList.add("printing-sheet");
    const done = () => {
      document.documentElement.classList.remove("printing-sheet");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  };

  return (
    <div className="stack tight">
      <div className="cluster" style={{ gap: 6 }}>
        <EngineTag engine={sheet.source} />
        <button className="btn small" onClick={print}>
          <Printer aria-hidden="true" />
          Print or save as PDF
        </button>
        <button className="btn small" onClick={() => navigator.clipboard?.writeText(sheetText(sheet, title)).then(() => toast("Cheat sheet copied as Markdown."))}>
          <Copy aria-hidden="true" />
          Copy
        </button>
      </div>

      <article className="cheat-sheet" aria-label={`Cheat sheet for ${title}`}>
        <header className="cs-head">
          <span className="cs-cat mono">{catalog}</span>
          <h3 className="cs-title">{title}</h3>
          <p className="cs-core">
            <Tex text={sheet.core} />
          </p>
        </header>

        <div className="cs-blocks">
          {sheet.blocks.map((b, i) => (
            <section key={i} className="cs-box">
              <h4 className="cs-box-title">
                <span>{b.title}</span>
                <Pg p={b.page} />
              </h4>
              <ul>
                {b.lines.map((l, j) => (
                  <li key={j}>
                    <Tex text={l} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <div className="cs-lower">
          {sheet.terms.length > 0 && (
            <section className="cs-box cs-terms">
              <h4 className="cs-box-title">Key terms</h4>
              <dl>
                {sheet.terms.map((t, i) => (
                  <div key={i}>
                    <dt>{t.term}</dt>
                    <dd>
                      <Tex text={t.def} /> <Pg p={t.page} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          {sheet.formulas.length > 0 && (
            <section className="cs-box cs-formulas">
              <h4 className="cs-box-title">Formulas</h4>
              <ul>
                {sheet.formulas.map((f, i) => (
                  <li key={i}>
                    <span className="cs-expr">
                      <Tex text={f.expr} />
                    </span>
                    {f.note && <span className="cs-note">{f.note}</span>}
                    <Pg p={f.page} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {sheet.traps.length > 0 && (
            <section className="cs-box cs-traps">
              <h4 className="cs-box-title">Watch out</h4>
              <ul>
                {sheet.traps.map((t, i) => (
                  <li key={i}>
                    <Tex text={t} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          {sheet.recall.length > 0 && (
            <section className="cs-box cs-recall">
              <h4 className="cs-box-title">Test yourself</h4>
              <ol>
                {sheet.recall.map((q, i) => (
                  <li key={i}>
                    <Tex text={q} />
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </article>
    </div>
  );
}
