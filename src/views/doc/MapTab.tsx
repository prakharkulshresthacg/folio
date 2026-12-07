import { useLiveQuery } from "dexie-react-hooks";
import { Copy, RotateCcw, Sparkles } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { EngineTag, Note, Working, errorText, toast } from "../../components/ui";
import { db, type MapNode } from "../../lib/db";
import { makeMap } from "../../lib/engine";
import type { ToolProps } from "./shared";

const ROW = 40;
const COL = [0, 210, 410, 600];
const W = [190, 180, 170, 160];

interface Placed {
  node: MapNode;
  depth: number;
  x: number;
  y: number;
  parent?: Placed;
}

function layout(root: MapNode): { nodes: Placed[]; height: number; width: number } {
  const nodes: Placed[] = [];
  let row = 0;
  const walk = (n: MapNode, depth: number, parent?: Placed): Placed => {
    const p: Placed = { node: n, depth: Math.min(depth, 3), x: COL[Math.min(depth, 3)], y: 0, parent };
    nodes.push(p);
    if (n.children.length && depth < 3) {
      const kids = n.children.map((c) => walk(c, depth + 1, p));
      p.y = (kids[0].y + kids[kids.length - 1].y) / 2;
    } else {
      p.y = row * ROW + ROW / 2;
      row++;
    }
    return p;
  };
  walk(root, 0);
  const maxDepth = Math.max(...nodes.map((n) => n.depth));
  return { nodes, height: Math.max(row, 1) * ROW, width: COL[maxDepth] + W[maxDepth] + 8 };
}

function toOutline(n: MapNode, depth = 0): string {
  const line = `${"  ".repeat(depth)}- ${n.label}${n.page ? ` (p. ${n.page})` : ""}`;
  return [line, ...n.children.map((c) => toOutline(c, depth + 1))].join("\n");
}

export default function MapTab({ doc, engineDoc, goPage }: ToolProps) {
  const saved = useLiveQuery(async () => (await db.maps.get(doc.id)) ?? null, [doc.id]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const abort = useRef<AbortController | null>(null);
  const placed = useMemo(() => (saved ? layout(saved.root) : null), [saved]);

  const generate = async () => {
    if (!engineDoc) return;
    setBusy(true);
    setErr("");
    abort.current = new AbortController();
    try {
      const r = await makeMap(engineDoc, { onStatus: setStatus, signal: abort.current.signal });
      await db.maps.put({ docId: doc.id, root: r.value, source: r.engine, createdAt: Date.now() });
      setNote(r.note ?? "");
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  if (saved === undefined) return <Working label="Loading" />;

  return (
    <div className="stack">
      <div className="between tool-head">
        <h2 className="title tool-title">Mind map</h2>
        {saved && (
          <span className="cluster" style={{ gap: 6 }}>
            <EngineTag engine={saved.source} />
            <button
              className="btn small"
              onClick={() => navigator.clipboard?.writeText(toOutline(saved.root)).then(() => toast("Outline copied. Paste it into any notes app."))}
            >
              <Copy aria-hidden="true" />
              Copy outline
            </button>
            <button className="btn small" onClick={generate} disabled={busy || !engineDoc}>
              <RotateCcw aria-hidden="true" />
              Redo
            </button>
          </span>
        )}
      </div>
      {busy && <Working label="Mapping concepts" status={status} />}
      {err && <Note kind="error">{err}</Note>}
      {note && <Note kind="warn">{note}</Note>}
      {!saved && !busy && (
        <div className="stack">
          <p className="muted measure">The document's topics as a tree: sections, the concepts inside them, and the page each is explained on. Click a concept to read it.</p>
          <div>
            <button className="btn primary" onClick={generate} disabled={!engineDoc}>
              <Sparkles aria-hidden="true" />
              Draw the map
            </button>
          </div>
        </div>
      )}
      {saved && placed && (
        <div className="mindmap-scroll" role="tree" aria-label={`Mind map of ${doc.title}`}>
          <div className="mindmap" style={{ width: placed.width, height: placed.height }}>
            <svg width={placed.width} height={placed.height} aria-hidden="true">
              {placed.nodes
                .filter((p) => p.parent)
                .map((p, i) => {
                  const a = p.parent!;
                  const x1 = a.x + W[a.depth];
                  const x2 = p.x;
                  const mx = (x1 + x2) / 2;
                  return <path key={i} d={`M${x1},${a.y} C${mx},${a.y} ${mx},${p.y} ${x2},${p.y}`} />;
                })}
            </svg>
            {placed.nodes.map((p) => (
              <button
                key={p.node.id}
                role="treeitem"
                aria-level={p.depth + 1}
                className={`mm-node d${p.depth}`}
                style={{ left: p.x, top: p.y - 15, width: W[p.depth] }}
                onClick={() => p.node.page && goPage(p.node.page)}
                title={p.node.page ? `${p.node.label}, page ${p.node.page}` : p.node.label}
              >
                <span className="mm-label">{p.node.label}</span>
                {p.node.page && p.depth > 0 ? <span className="mono faint">{p.node.page}</span> : null}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
