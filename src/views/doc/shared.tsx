import { useEffect, useState } from "react";
import type { DocRecord } from "../../lib/db";
import { loadEngineDoc, type EngineDoc, type PageRange } from "../../lib/engine";

/** The engine's view of a document, reloaded when its pages change. */
export function useEngineDoc(doc: DocRecord | null | undefined): EngineDoc | null {
  const [ed, setEd] = useState<EngineDoc | null>(null);
  const key = doc ? `${doc.id}:${doc.pageCount}:${doc.wordCount}:${doc.visualMode ? 1 : 0}:${doc.status}` : "";
  useEffect(() => {
    let live = true;
    if (!doc || doc.status !== "ready") {
      setEd(null);
      return;
    }
    loadEngineDoc(doc).then((d) => live && setEd(d));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return ed;
}

export interface ToolProps {
  doc: DocRecord;
  engineDoc: EngineDoc | null;
  goPage: (page: number) => void;
  /** Prefill the Ask tab, e.g. from a selection. */
  askSeed?: string;
  clearSeed?: () => void;
  /** Send a question to the Ask tab. */
  onAsk: (q: string) => void;
}

export function RangePicker({ pageCount, value, onChange }: { pageCount: number; value: PageRange; onChange: (r: PageRange) => void }) {
  const whole = value.from === 1 && value.to === pageCount;
  return (
    <fieldset className="range-pick">
      <legend className="caps faint">Pages</legend>
      <div className="cluster" style={{ gap: 8 }}>
        <button type="button" className="btn small" aria-pressed={whole} onClick={() => onChange({ from: 1, to: pageCount })}>
          All {pageCount}
        </button>
        <label className="cluster" style={{ gap: 6 }}>
          <span className="sr-only">From page</span>
          <input
            className="input mono"
            type="number"
            min={1}
            max={pageCount}
            value={value.from}
            onChange={(e) => {
              const from = Math.max(1, Math.min(pageCount, Number(e.target.value) || 1));
              onChange({ from, to: Math.max(from, value.to) });
            }}
            style={{ width: 76, minHeight: 32 }}
          />
          <span className="faint">to</span>
          <span className="sr-only">To page</span>
          <input
            className="input mono"
            type="number"
            min={1}
            max={pageCount}
            value={value.to}
            onChange={(e) => {
              const to = Math.max(1, Math.min(pageCount, Number(e.target.value) || pageCount));
              onChange({ from: Math.min(value.from, to), to });
            }}
            style={{ width: 76, minHeight: 32 }}
          />
        </label>
      </div>
    </fieldset>
  );
}

export function PageLink({ page, goPage }: { page?: number; goPage: (p: number) => void }) {
  if (!page) return null;
  return (
    <button type="button" className="page-link mono" onClick={() => goPage(page)} aria-label={`Go to page ${page}`}>
      p.{page}
    </button>
  );
}
