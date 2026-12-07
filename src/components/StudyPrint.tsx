import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Card } from "../lib/db";
import { recallAt } from "../lib/srs";
import type { PagePoint } from "../lib/stats";

interface Props {
  points: PagePoint[];
  /** Cards behind the points, used to draw the per-card tips that make the outline. */
  cards?: Card[];
  size?: "full" | "mini";
  /** Interactive prints decode a page on focus and open it on click. */
  onOpenPage?: (page: number) => void;
  onFocusPage?: (p: PagePoint | null) => void;
  label: string;
  animate?: boolean;
}

const C = 200;
const R = 184;
const HUB = 20;

const polar = (deg: number, r: number) => {
  const a = ((deg - 90) * Math.PI) / 180;
  return [C + r * Math.cos(a), C + r * Math.sin(a)] as const;
};

/** Many pages fold into at most this many spokes so the print stays legible. */
const MAX_SPOKES = 160;

interface Spoke {
  from: number;
  to: number;
  recall: number;
  cards: number;
  due: number;
  read: boolean;
}

function toSpokes(points: PagePoint[]): Spoke[] {
  const per = Math.max(1, Math.ceil(points.length / MAX_SPOKES));
  const out: Spoke[] = [];
  for (let i = 0; i < points.length; i += per) {
    const g = points.slice(i, i + per);
    const carded = g.filter((p) => p.cards > 0);
    out.push({
      from: g[0].page,
      to: g[g.length - 1].page,
      recall: carded.length ? carded.reduce((s, p) => s + p.recall * p.cards, 0) / carded.reduce((s, p) => s + p.cards, 0) : Math.max(...g.map((p) => p.recall)),
      cards: g.reduce((s, p) => s + p.cards, 0),
      due: g.reduce((s, p) => s + p.due, 0),
      read: g.some((p) => p.read),
    });
  }
  return out;
}

export function StudyPrint({ points, cards = [], size = "full", onOpenPage, onFocusPage, label, animate = true }: Props) {
  const spokes = useMemo(() => toSpokes(points), [points]);
  const n = spokes.length || 1;
  const step = 360 / n;
  const [focus, setFocus] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const full = size === "full";

  // The outline runs through one tip per card inside each page's sector, so a
  // page of strong and weak cards reads as a jagged edge rather than a smooth arc.
  const outline = useMemo(() => {
    const now = Date.now();
    const byPage = new Map<number, number[]>();
    for (const c of cards) {
      if (c.suspended || !c.page) continue;
      const list = byPage.get(c.page) ?? [];
      list.push(Math.max(0.08, recallAt(c, now)));
      byPage.set(c.page, list);
    }
    const pts: string[] = [];
    spokes.forEach((s, i) => {
      const tips: number[] = [];
      for (let p = s.from; p <= s.to; p++) tips.push(...(byPage.get(p) ?? []));
      const vals = tips.length ? tips : [s.recall];
      vals.forEach((v, k) => {
        const deg = i * step + (vals.length === 1 ? 0 : ((k + 0.5) / vals.length - 0.5) * step * 0.9);
        const [x, y] = polar(deg, HUB + v * (R - HUB));
        pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
      });
    });
    return pts.length >= 3 ? `M${pts.join("L")}Z` : "";
  }, [spokes, cards, step]);

  const pick = (i: number | null) => {
    setFocus(i);
    onFocusPage?.(i === null ? null : { page: spokes[i].from, cards: spokes[i].cards, recall: spokes[i].recall, read: spokes[i].read, due: spokes[i].due });
  };

  const fromPointer = (e: PointerEvent<SVGSVGElement>) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return;
    const x = ((e.clientX - box.left) / box.width) * 400 - C;
    const y = ((e.clientY - box.top) / box.height) * 400 - C;
    const dist = Math.hypot(x, y);
    if (dist < HUB * 0.6 || dist > R + 12) return pick(null);
    let deg = (Math.atan2(y, x) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;
    pick(Math.round(deg / step) % n);
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
      e.preventDefault();
      pick(focus === null ? 0 : (focus + 1) % n);
    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
      e.preventDefault();
      pick(focus === null ? n - 1 : (focus - 1 + n) % n);
    } else if (e.key === "Home") {
      e.preventDefault();
      pick(0);
    } else if (e.key === "End") {
      e.preventDefault();
      pick(n - 1);
    } else if ((e.key === "Enter" || e.key === " ") && focus !== null && onOpenPage) {
      e.preventDefault();
      onOpenPage(spokes[focus].from);
    } else if (e.key === "Escape") pick(null);
  };

  // Draw-in once per mount of a full print.
  const [drawn, setDrawn] = useState(!animate || !full);
  useEffect(() => {
    if (drawn) return;
    const t = requestAnimationFrame(() => setDrawn(true));
    return () => cancelAnimationFrame(t);
  }, [drawn]);

  const rings = full ? [0.2, 0.4, 0.6, 0.8, 1] : [0.5, 1];
  const fine = full ? [0.1, 0.3, 0.5, 0.7, 0.9] : [];
  const radials = Math.max(spokes.length, 3);
  const f = focus !== null ? spokes[focus] : null;
  const interactive = !!onOpenPage;

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 400 400"
      className={`print ${full ? "print-full" : "print-mini"} ${drawn ? "drawn" : ""}`}
      role={interactive ? "group" : "img"}
      aria-label={label}
      aria-roledescription={interactive ? "study print" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onPointerMove={interactive ? fromPointer : undefined}
      onPointerLeave={interactive ? () => pick(null) : undefined}
      onClick={interactive ? () => f && onOpenPage?.(f.from) : undefined}
      onKeyDown={interactive ? onKey : undefined}
      onBlur={interactive ? () => pick(null) : undefined}
    >
      <title>{label}</title>
      <g className="grid">
        {fine.map((r) => (
          <circle key={`f${r}`} cx={C} cy={C} r={HUB + r * (R - HUB)} className="g2" />
        ))}
        {rings.map((r) => (
          <circle key={r} cx={C} cy={C} r={HUB + r * (R - HUB)} />
        ))}
        {Array.from({ length: radials }, (_, i) => {
          const [x1, y1] = polar((i * 360) / radials, HUB);
          const [x2, y2] = polar((i * 360) / radials, R);
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} />;
        })}
      </g>
      {full &&
        spokes.map((s, i) => {
          if (!s.cards) return null;
          const [x1, y1] = polar(i * step, HUB);
          const [x2, y2] = polar(i * step, HUB + s.recall * (R - HUB));
          return <line key={i} className="spoke" x1={x1} y1={y1} x2={x2} y2={y2} />;
        })}
      {outline && <path className="trace" d={outline} pathLength={1} />}
      {f && (
        <g className="focus">
          {(() => {
            const i = focus!;
            const [x1, y1] = polar(i * step, HUB);
            const [x2, y2] = polar(i * step, HUB + f.recall * (R - HUB));
            const [lx, ly] = polar(i * step, R);
            return (
              <>
                <line x1={x1} y1={y1} x2={lx} y2={ly} className="focus-guide" />
                <line x1={x1} y1={y1} x2={x2} y2={y2} className="focus-spoke" />
                <rect x={x2 - 4} y={y2 - 4} width={8} height={8} className="focus-tip" />
              </>
            );
          })()}
        </g>
      )}
      <circle cx={C} cy={C} r={HUB} className="hub" />
    </svg>
  );
}

export function spokeText(p: PagePoint | null, pageCount: number): string {
  if (!p) return `${pageCount} page${pageCount === 1 ? "" : "s"}`;
  if (!p.cards) return `Page ${p.page} · ${p.read ? "read, no cards yet" : "not read yet"}`;
  return `Page ${p.page} · ${p.cards} card${p.cards === 1 ? "" : "s"} · recall ${Math.round(p.recall * 100)}%${p.due ? ` · ${p.due} due` : ""}`;
}
