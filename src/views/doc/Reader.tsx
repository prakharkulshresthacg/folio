import { useLiveQuery } from "dexie-react-hooks";
import { FocusBar, FocusText } from "../../components/FocusBar";
import { award } from "../../lib/game";
import { Minus, Plus } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type RefObject } from "react";
import { Working } from "../../components/ui";
import { db, docPages, type DocRecord } from "../../lib/db";
import { loadForView, renderPage } from "../../lib/pdf";
import { embedUrl, fmtTime, seekPlayer } from "../../lib/youtube";

export interface ReaderHandle {
  goPage: (n: number, smooth?: boolean) => void;
}

interface Props {
  doc: DocRecord;
  onSelection: (s: { text: string; page?: number; rect: DOMRect } | null) => void;
}

/** Marks a page read after it has been mostly on screen for a few seconds. */
const READ_AFTER_MS = 4000;

export const Reader = forwardRef<ReaderHandle, Props>(function Reader({ doc, onSelection }, ref) {
  const scroller = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState(doc.lastPage || 1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(720);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [aspect, setAspect] = useState(1.414);
  const [failed, setFailed] = useState("");
  const textPages = useLiveQuery(() => (doc.kind === "text" ? docPages(doc.id) : Promise.resolve([])), [doc.id, doc.kind, doc.pageCount]);
  const readSet = useRef(new Set(doc.readPages ?? []));
  const frame = useRef<HTMLIFrameElement>(null);
  const video = doc.video;
  const timeOf = (n: number) => (video?.timed ? video.starts[n - 1] : undefined);
  const [firstStart] = useState(() => timeOf(doc.lastPage || 1) ?? 0);
  const visibleSince = useRef(new Map<number, number>());

  const goPage = useCallback((n: number, smooth = true) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-page="${n}"]`);
    if (el && scroller.current) {
      scroller.current.scrollTo({ top: el.offsetTop - 16, behavior: smooth ? "smooth" : "auto" });
      setCurrent(n);
    }
    // In a video, moving to a stretch of transcript also moves the video there.
    const t = timeOf(n);
    if (t !== undefined && smooth) seekPlayer(frame.current, t);
  }, [video]);
  useImperativeHandle(ref, () => ({ goPage }), [goPage]);

  // Load the PDF for display.
  useEffect(() => {
    if (doc.kind !== "pdf" || doc.status !== "ready") return;
    let live = true;
    loadForView(doc.id, async () => {
      const f = await db.files.get(doc.id);
      if (!f) throw new Error("The original PDF is missing from storage.");
      return f.blob.arrayBuffer();
    })
      .then(async (p) => {
        if (!live) return;
        const first = await p.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        if (live) {
          setAspect(vp.height / vp.width);
          setPdf(p);
        }
      })
      .catch((e: unknown) => live && setFailed(e instanceof Error ? e.message : "Could not open this PDF."));
    return () => {
      live = false;
    };
  }, [doc.id, doc.kind, doc.status]);

  // Fit pages to the reader width.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(280, el.clientWidth - 48)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Jump to the last page read once pages exist.
  const ready = doc.kind === "pdf" ? !!pdf : !!textPages?.length;
  const jumped = useRef(false);
  useEffect(() => {
    if (!ready || jumped.current) return;
    jumped.current = true;
    const params = new URLSearchParams(location.hash.split("?")[1] ?? "");
    const target = Number(params.get("page")) || doc.lastPage || 1;
    if (target > 1) requestAnimationFrame(() => goPage(target, false));
  }, [ready, doc.lastPage, goPage]);

  // Track the current page and pages read.
  useEffect(() => {
    const root = scroller.current;
    if (!root || !ready) return;
    const ratios = new Map<number, number>();
    const io = new IntersectionObserver(
      (entries) => {
        const t = Date.now();
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.page);
          ratios.set(n, e.intersectionRatio);
          if (e.intersectionRatio >= 0.45 || (e.isIntersecting && e.intersectionRect.height > root.clientHeight * 0.6)) {
            if (!visibleSince.current.has(n)) visibleSince.current.set(n, t);
          } else visibleSince.current.delete(n);
        }
        let best = 0;
        let bestR = 0;
        for (const [n, r] of ratios) if (r > bestR) (best = n), (bestR = r);
        if (best) setCurrent(best);
      },
      { root, threshold: [0, 0.2, 0.45, 0.7, 1] },
    );
    root.querySelectorAll("[data-page]").forEach((el) => io.observe(el));
    const tick = window.setInterval(() => {
      const t = Date.now();
      let changed = 0;
      for (const [n, since] of visibleSince.current) {
        if (t - since >= READ_AFTER_MS && !readSet.current.has(n)) {
          readSet.current.add(n);
          changed++;
        }
      }
      if (changed) award(changed * 2, "read", undefined, { quiet: true });
      if (changed) db.docs.update(doc.id, { readPages: [...readSet.current].sort((a, b) => a - b) });
    }, 1000);
    return () => {
      io.disconnect();
      window.clearInterval(tick);
    };
  }, [ready, doc.id, doc.pageCount, zoom]);

  // Remember where the student stopped.
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (current !== doc.lastPage) db.docs.update(doc.id, { lastPage: current, openedAt: Date.now() });
    }, 800);
    return () => window.clearTimeout(t);
  }, [current, doc.id, doc.lastPage]);

  // Selection inside the reader.
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const check = () => {
      const sel = window.getSelection();
      const text = sel?.toString().replace(/\s+/g, " ").trim() ?? "";
      if (!sel || sel.rangeCount === 0 || text.length < 3 || !root.contains(sel.anchorNode)) {
        onSelection(null);
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const pageEl = (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest<HTMLElement>("[data-page]");
      onSelection({ text: text.slice(0, 2000), page: pageEl ? Number(pageEl.dataset.page) : undefined, rect });
    };
    const up = () => window.setTimeout(check, 10);
    root.addEventListener("mouseup", up);
    root.addEventListener("keyup", up);
    const onScroll = () => onSelection(null);
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      root.removeEventListener("mouseup", up);
      root.removeEventListener("keyup", up);
      root.removeEventListener("scroll", onScroll);
    };
  }, [onSelection]);

  const pageW = Math.round(width * zoom);
  const pageNums = useMemo(() => Array.from({ length: doc.pageCount }, (_, i) => i + 1), [doc.pageCount]);

  return (
    <div className={`reader ${video ? "has-video" : ""}`}>
      {video && (
        <div className="video-frame">
          <iframe
            ref={frame}
            src={embedUrl(video.youtubeId, firstStart)}
            title={`${doc.title} (YouTube video)`}
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            referrerPolicy="strict-origin-when-cross-origin"
            allowFullScreen
          />
        </div>
      )}
      <div className="reader-bar">
        <span className="mono">
          Page{" "}
          <input
            className="input mono page-jump"
            aria-label="Go to page"
            type="number"
            min={1}
            max={doc.pageCount}
            value={current}
            onChange={(e) => {
              const n = Math.max(1, Math.min(doc.pageCount, Number(e.target.value) || 1));
              goPage(n, false);
            }}
          />{" "}
          of {doc.pageCount}
        </span>
        <span className="mono faint">{readSet.current.size} read</span>
        <span className="grow" />
        {doc.kind !== "pdf" && <FocusBar className="compact" />}
        {doc.kind === "pdf" && (
          <span className="cluster" style={{ gap: 6 }}>
            <button className="icon-btn" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.15).toFixed(2)))} disabled={zoom <= 0.5}>
              <Minus />
            </button>
            <button className="btn small" onClick={() => setZoom(1)} aria-label="Fit width">
              {Math.round(zoom * 100)}%
            </button>
            <button className="icon-btn" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(2.5, +(z + 0.15).toFixed(2)))} disabled={zoom >= 2.5}>
              <Plus />
            </button>
          </span>
        )}
      </div>
      <div className="reader-scroll" ref={scroller} tabIndex={0} aria-label={`${doc.title}, pages`}>
        {failed && <div className="note error">{failed}</div>}
        {doc.kind === "pdf" ? (
          pdf ? (
            pageNums.map((n) => <PdfPage key={n} pdf={pdf} n={n} width={pageW} aspect={aspect} root={scroller} />)
          ) : (
            !failed && <Working label="Opening PDF" />
          )
        ) : textPages ? (
          textPages.map((p) => (
            <article key={p.n} className="text-page" data-page={p.n} aria-label={`Page ${p.n}`}>
              {timeOf(p.n) !== undefined ? (
                <button className="text-page-no mono video-time" onClick={() => seekPlayer(frame.current, timeOf(p.n)!)} aria-label={`Play from ${fmtTime(timeOf(p.n)!)}`}>
                  ▶ {fmtTime(timeOf(p.n)!)}
                </button>
              ) : (
                <span className="text-page-no mono faint">P. {p.n}</span>
              )}
              {doc.origin === "repo" && p.n > 1 ? (
                <>
                  <h2 className="text-page-head mono code-file-head">{p.headings[0]}</h2>
                  <pre className="code-page">{p.text.slice(p.text.indexOf("\n\n") + 2)}</pre>
                </>
              ) : p.text.split(/\n{2,}/).map((para, i) =>
                doc.origin === "repo" && i === 3 ? (
                  <pre key={i} className="code-page">
                    {para}
                  </pre>
                ) :
                p.headings.includes(para.trim()) ? (
                  <h2 key={i} className="text-page-head">
                    {para}
                  </h2>
                ) : (
                  <p key={i}>
                    <FocusText text={para} />
                  </p>
                ),
              )}
            </article>
          ))
        ) : (
          <Working label="Opening" />
        )}
      </div>
    </div>
  );
});

function PdfPage({
  pdf,
  n,
  width,
  aspect,
  root,
}: {
  pdf: PDFDocumentProxy;
  n: number;
  width: number;
  aspect: number;
  root: RefObject<HTMLDivElement | null>;
}) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [h, setH] = useState(Math.round(width * aspect));

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setNear(es[0].isIntersecting), { root: root.current, rootMargin: "1200px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!near || !canvas.current || !text.current) return;
    const job = renderPage(pdf, n, canvas.current, text.current, width);
    job.done
      .then(() => {
        if (canvas.current) setH(parseFloat(canvas.current.style.height) || Math.round(width * aspect));
      })
      .catch(() => undefined);
    return () => job.cancel();
  }, [near, pdf, n, width, aspect]);

  useEffect(() => {
    if (!near && canvas.current) {
      // Free memory for pages far off screen.
      canvas.current.width = 0;
      canvas.current.height = 0;
      text.current?.replaceChildren();
    }
  }, [near]);

  useEffect(() => {
    if (!near) setH(Math.round(width * aspect));
  }, [width, aspect, near]);

  return (
    <div className="pdf-page" data-page={n} ref={holder} style={{ width, height: h }} aria-label={`Page ${n}`}>
      <canvas ref={canvas} />
      <div className="textLayer" ref={text} />
    </div>
  );
}
