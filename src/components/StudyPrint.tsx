import { Maximize2, Minus, Plus } from "lucide-react";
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

/** At 1x, many pages fold into at most this many spokes; zooming in unfolds them. */
const MAX_SPOKES = 160;

interface Spoke {
  from: number;
  to: number;
  recall: number;
  cards: number;
  due: number;
  read: boolean;
}

function toSpokes(points: PagePoint[], max: number): Spoke[] {
  const per = Math.max(1, Math.ceil(points.length / max));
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

interface View {
  x: number;
  y: number;
  z: number;
}
const FIT: View = { x: C, y: C, z: 1 };

const clampView = (v: View, maxZ: number): View => {
  const z = Math.min(maxZ, Math.max(1, v.z));
  const half = 200 / z;
  // Keep the circle in view: the centre may roam only as far as the rim.
  const lim = Math.max(0, R + 10 - half);
  return { z, x: Math.min(C + lim, Math.max(C - lim, v.x)), y: Math.min(C + lim, Math.max(C - lim, v.y)) };
};

export function StudyPrint({ points, cards = [], size = "full", onOpenPage, onFocusPage, label, animate = true }: Props) {
  const full = size === "full";
  const interactive = !!onOpenPage;
  const zoomable = full && interactive;
  // Zoom far enough that every page gets a clear sector of its own.
  const maxZ = zoomable ? Math.max(3, Math.min(32, points.length / 16)) : 1;

  const [view, setView] = useState<View>(FIT);
  const target = useRef<View>(FIT);
  const raf = useRef(0);
  const viewRef = useRef(view);
  viewRef.current = view;

  // Spoke budget follows the zoom level in powers of two, so the fold changes in steps, not every frame.
  const bucket = Math.pow(2, Math.floor(Math.log2(view.z)));
  const spokes = useMemo(() => toSpokes(points, MAX_SPOKES * bucket), [points, bucket]);
  const n = spokes.length || 1;
  const step = 360 / n;
  const [focusPage, setFocusPage] = useState<number | null>(null);
  const focus = focusPage === null ? null : spokes.findIndex((s) => focusPage >= s.from && focusPage <= s.to);
  const f = focus !== null && focus >= 0 ? spokes[focus] : null;
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxW, setBoxW] = useState(480);

  useEffect(() => {
    const el = svgRef.current;
    if (!el || !full) return;
    const ro = new ResizeObserver(([e]) => setBoxW(e.contentRect.width || 480));
    ro.observe(el);
    return () => ro.disconnect();
  }, [full]);

  /* ---------- Smooth zoom ---------- */
  const animateTo = (next: View, instant = false) => {
    target.current = clampView(next, maxZ);
    cancelAnimationFrame(raf.current);
    const reduce = document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (instant || reduce) return setView(target.current);
    const tick = () => {
      const cur = viewRef.current;
      const t = target.current;
      const k = 0.22;
      const nx = { x: cur.x + (t.x - cur.x) * k, y: cur.y + (t.y - cur.y) * k, z: cur.z * Math.pow(t.z / cur.z, k) };
      const done = Math.abs(nx.z - t.z) < 0.002 * t.z && Math.abs(nx.x - t.x) < 0.05 && Math.abs(nx.y - t.y) < 0.05;
      viewRef.current = done ? t : nx;
      setView(viewRef.current);
      if (!done) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);

  /** Zoom by a factor, keeping the SVG point (px, py) where it is on screen. */
  const zoomAt = (factor: number, px = target.current.x, py = target.current.y, instant = false) => {
    const t = target.current;
    const z = Math.min(maxZ, Math.max(1, t.z * factor));
    const r = t.z / z;
    animateTo({ z, x: px + (t.x - px) * r, y: py + (t.y - py) * r }, instant);
  };

  const toSvg = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    const m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
    return { x: p.x, y: p.y };
  };

  // Wheel zoom needs a non-passive listener. Scrolling out at 1x scrolls the page as usual.
  useEffect(() => {
    const el = svgRef.current;
    if (!el || !zoomable) return;
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY > 0 && target.current.z <= 1.001) return;
      e.preventDefault();
      const p = toSvg(e.clientX, e.clientY);
      if (!p) return;
      zoomAt(Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)), p.x, p.y);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
    // zoomAt reads refs only; maxZ changes with the document.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoomable, maxZ]);

  /* ---------- Focus ---------- */
  const pick = (i: number | null) => {
    setFocusPage(i === null ? null : spokes[i].from);
    onFocusPage?.(i === null ? null : { page: spokes[i].from, cards: spokes[i].cards, recall: spokes[i].recall, read: spokes[i].read, due: spokes[i].due });
  };

  const indexAt = (x: number, y: number): number | null => {
    const dx = x - C;
    const dy = y - C;
    const dist = Math.hypot(dx, dy);
    if (dist < HUB * 0.6 || dist > R + 12) return null;
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;
    return Math.round(deg / step) % n;
  };

  /* ---------- Drag to pan, pinch to zoom ---------- */
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; moved: boolean; pinch?: number } | null>(null);

  const onDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!zoomable) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ptrs.current.size === 2) {
      const [a, b] = [...ptrs.current.values()];
      drag.current = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, moved: true, pinch: Math.hypot(a.x - b.x, a.y - b.y) };
    } else drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };

  const onMove = (e: PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (zoomable && d && ptrs.current.has(e.pointerId)) {
      ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const scale = 400 / target.current.z / (svgRef.current?.getBoundingClientRect().width || 400);
      if (ptrs.current.size === 2 && d.pinch) {
        const [a, b] = [...ptrs.current.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = toSvg((a.x + b.x) / 2, (a.y + b.y) / 2);
        if (mid && dist > 0) zoomAt(dist / d.pinch, mid.x, mid.y, true);
        d.pinch = dist;
        return;
      }
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.hypot(dx, dy) > 4 && target.current.z > 1) {
        d.moved = true;
        svgRef.current?.setPointerCapture(e.pointerId);
      }
      if (d.moved) {
        d.x = e.clientX;
        d.y = e.clientY;
        const t = target.current;
        animateTo({ ...t, x: t.x - dx * scale, y: t.y - dy * scale }, true);
        return;
      }
    }
    if (!interactive) return;
    const p = toSvg(e.clientX, e.clientY);
    if (p) pick(indexAt(p.x, p.y));
  };

  const onUp = (e: PointerEvent<SVGSVGElement>) => {
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size === 0) setTimeout(() => (drag.current = null), 0);
  };

  const onClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (drag.current?.moved) return;
    const p = toSvg(e.clientX, e.clientY);
    if (p && Math.hypot(p.x - C, p.y - C) < HUB) {
      if (target.current.z > 1) animateTo(FIT);
      return;
    }
    if (f) onOpenPage?.(f.from);
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    const cur = focus === null || focus < 0 ? null : focus;
    const go = (i: number) => {
      e.preventDefault();
      pick(i);
      // Follow the focus when zoomed in.
      if (target.current.z > 1.5) {
        const [x, y] = polar(i * step, (HUB + R) / 2);
        animateTo({ ...target.current, x, y });
      }
    };
    if (e.key === "ArrowRight" || e.key === "ArrowDown") go(cur === null ? 0 : (cur + 1) % n);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") go(cur === null ? n - 1 : (cur - 1 + n) % n);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(n - 1);
    else if (zoomable && (e.key === "+" || e.key === "=")) {
      e.preventDefault();
      const [x, y] = cur === null ? [target.current.x, target.current.y] : polar(cur * step, (HUB + R) / 2);
      zoomAt(2, x, y);
    } else if (zoomable && (e.key === "-" || e.key === "_")) {
      e.preventDefault();
      zoomAt(0.5);
    } else if (zoomable && e.key === "0") {
      e.preventDefault();
      animateTo(FIT);
    } else if ((e.key === "Enter" || e.key === " ") && f && onOpenPage) {
      e.preventDefault();
      onOpenPage(f.from);
    } else if (e.key === "Escape") {
      if (target.current.z > 1) animateTo(FIT);
      pick(null);
    }
  };

  /* ---------- Drawing ---------- */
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
        pts.push(`${x.toFixed(2)},${y.toFixed(2)}`);
      });
    });
    return pts.length >= 3 ? `M${pts.join("L")}Z` : "";
  }, [spokes, cards, step]);

  // Draw-in once per mount of a full print.
  const [drawn, setDrawn] = useState(!animate || !full);
  useEffect(() => {
    if (drawn) return;
    const t = requestAnimationFrame(() => requestAnimationFrame(() => setDrawn(true)));
    return () => cancelAnimationFrame(t);
  }, [drawn]);

  // Rotate the focus marker the short way round, so it glides between pages.
  const angle = useRef(0);
  if (f && focus !== null) {
    let a = focus * step;
    while (a - angle.current > 180) a -= 360;
    while (a - angle.current < -180) a += 360;
    angle.current = a;
  }

  const reduceMotion = typeof document !== "undefined" && (document.documentElement.dataset.motion === "reduce" || matchMedia("(prefers-reduced-motion: reduce)").matches);
  const rings = full ? [0.2, 0.4, 0.6, 0.8, 1] : [0.5, 1];
  const fine = full ? [0.1, 0.3, 0.5, 0.7, 0.9] : [];
  const radials = Math.max(spokes.length, 3);
  const z = view.z;
  const half = 200 / z;
  const vb = `${(view.x - half).toFixed(3)} ${(view.y - half).toFixed(3)} ${(2 * half).toFixed(3)} ${(2 * half).toFixed(3)}`;
  const unit = 400 / z / boxW; // SVG units per screen pixel

  // Page numbers around the rim, spaced at least ~34px apart on screen, only those in view.
  const labels = useMemo(() => {
    // Fitted, a big document shows only its outline; numbers appear once you zoom in.
    if (!full || (view.z < 1.4 && n > 24)) return [];
    // Fitted, numbers ring the rim; zoomed, they follow the ring through the middle of the view.
    const lr = view.z < 1.4 ? R + 12 * unit : Math.min(R + 12 * unit, Math.max(HUB + 16 * unit, Math.hypot(view.x - C, view.y - C)));
    const px = ((step * Math.PI) / 180) * lr / unit;
    const every = Math.max(1, Math.ceil(34 / px));
    if (every > n / 4 && n > 8) return [];
    const out: { i: number; x: number; y: number; text: string }[] = [];
    for (let i = 0; i < n; i += every) {
      const [x, y] = polar(i * step, lr);
      if (Math.abs(x - view.x) > half + 20 || Math.abs(y - view.y) > half + 20) continue;
      const s = spokes[i];
      out.push({ i, x, y, text: s.from === s.to ? `${s.from}` : `${s.from}–${s.to}` });
    }
    return out;
  }, [full, step, unit, n, spokes, view.x, view.y, view.z, half]);

  const svg = (
    <svg
      ref={svgRef}
      viewBox={full ? vb : "0 0 400 400"}
      className={`print ${full ? "print-full" : "print-mini"} ${drawn ? "drawn" : ""} ${z > 1.01 ? "zoomed" : ""}`}
      role={interactive ? "group" : "img"}
      aria-label={label}
      aria-roledescription={interactive ? "study print" : undefined}
      tabIndex={interactive ? 0 : undefined}
      onPointerDown={zoomable ? onDown : undefined}
      onPointerMove={interactive ? onMove : undefined}
      onPointerUp={zoomable ? onUp : undefined}
      onPointerCancel={zoomable ? onUp : undefined}
      onPointerLeave={interactive ? () => !drag.current && pick(null) : undefined}
      onClick={interactive ? onClick : undefined}
      onKeyDown={interactive ? onKey : undefined}
      onBlur={interactive ? () => pick(null) : undefined}
      style={zoomable ? { touchAction: "none" } : undefined}
    >
      {!interactive && <title>{label}</title>}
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

      {full && (
        <g className="sweep" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5].map((k) => {
            const a0 = -k * 5;
            const [x1, y1] = polar(a0, R);
            const [x2, y2] = polar(a0 - 5, R);
            return <path key={k} d={`M${C},${C}L${x1},${y1}A${R},${R} 0 0 0 ${x2},${y2}Z`} style={{ opacity: 0.12 * (1 - k / 6) }} />;
          })}
          <line x1={C} y1={C} x2={C} y2={C - R} className="sweep-edge" />
          {/* SVG-native rotation pivots on the print centre at any zoom; CSS origins don't follow a moving viewBox. */}
          {!reduceMotion && <animateTransform attributeName="transform" type="rotate" from={`0 ${C} ${C}`} to={`360 ${C} ${C}`} dur="9s" repeatCount="indefinite" />}
        </g>
      )}

      {full && f && (
        <g className="focus-wedge-g" transform={`rotate(${angle.current} ${C} ${C})`} aria-hidden="true">
          {(() => {
            const [x1, y1] = polar(-step / 2, R);
            const [x2, y2] = polar(step / 2, R);
            const [h1x, h1y] = polar(step / 2, HUB);
            const [h2x, h2y] = polar(-step / 2, HUB);
            return <path className="focus-wedge" d={`M${h2x},${h2y}L${x1},${y1}A${R},${R} 0 0 1 ${x2},${y2}L${h1x},${h1y}A${HUB},${HUB} 0 0 0 ${h2x},${h2y}Z`} />;
          })()}
        </g>
      )}

      {full &&
        spokes.map((s, i) => {
          if (!s.cards) {
            if (!s.read) return null;
            // Read but no cards yet: a short mark on the rim.
            const [x1, y1] = polar(i * step, R - 12);
            const [x2, y2] = polar(i * step, R);
            return <line key={i} className="read-tick" x1={x1} y1={y1} x2={x2} y2={y2} style={{ "--d": `${Math.round((i / n) * 700)}ms` } as React.CSSProperties} />;
          }
          const [x1, y1] = polar(i * step, HUB);
          const [x2, y2] = polar(i * step, HUB + s.recall * (R - HUB));
          return <line key={i} className="spoke" x1={x1} y1={y1} x2={x2} y2={y2} style={{ "--d": `${Math.round((i / n) * 700)}ms` } as React.CSSProperties} />;
        })}
      {outline && <path className="trace" d={outline} pathLength={1} />}

      {labels.map((l) => (
        <text key={l.i} x={l.x} y={l.y} className={`rim-label ${focus === l.i ? "on" : ""}`} style={{ fontSize: 10 * unit, strokeWidth: 4 * unit }} textAnchor="middle" dominantBaseline="middle">
          {l.text}
        </text>
      ))}

      {f && focus !== null && (
        <g className="focus">
          {(() => {
            const [x1, y1] = polar(focus * step, HUB);
            const [x2, y2] = polar(focus * step, HUB + f.recall * (R - HUB));
            const [lx, ly] = polar(focus * step, R);
            return (
              <>
                <line x1={x1} y1={y1} x2={lx} y2={ly} className="focus-guide" />
                {f.cards > 0 && <line x1={x1} y1={y1} x2={x2} y2={y2} className="focus-spoke" />}
                <circle cx={f.cards > 0 ? x2 : lx} cy={f.cards > 0 ? y2 : ly} r={4.5 * unit} className="focus-tip" />
              </>
            );
          })()}
        </g>
      )}
      <circle cx={C} cy={C} r={HUB} className="hub" />
    </svg>
  );

  if (!zoomable) return svg;
  return (
    <div className="print-zoom">
      {svg}
      <div className="print-tools" role="group" aria-label="Zoom">
        <button className="icon-btn" onClick={() => zoomAt(0.5)} disabled={view.z <= 1.001} aria-label="Zoom out">
          <Minus />
        </button>
        <span className="mono small print-z" aria-live="polite">
          {view.z < 9.95 ? view.z.toFixed(1) : Math.round(view.z)}×
        </span>
        <button className="icon-btn" onClick={() => zoomAt(2)} disabled={view.z >= maxZ - 0.01} aria-label="Zoom in">
          <Plus />
        </button>
        <button className="icon-btn" onClick={() => animateTo(FIT)} disabled={view.z <= 1.001} aria-label="Fit the whole print">
          <Maximize2 />
        </button>
      </div>
    </div>
  );
}

export function spokeText(p: PagePoint | null, pageCount: number): string {
  if (!p) return `${pageCount} page${pageCount === 1 ? "" : "s"}${pageCount > 40 ? " · scroll or pinch to zoom in" : ""}`;
  if (!p.cards) return `Page ${p.page} · ${p.read ? "read, no cards yet" : "not read yet"}`;
  return `Page ${p.page} · ${p.cards} card${p.cards === 1 ? "" : "s"} · recall ${Math.round(p.recall * 100)}%${p.due ? ` · ${p.due} due` : ""}`;
}
