import { ArrowLeft, ArrowRight, Check, List, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { award } from "../lib/game";
import { Markdown } from "../lib/markdown";

/**
 * A lesson shown one small step at a time: a progress track, one chunk on
 * screen, and a single obvious next action. Built for reading in flow: no
 * wall of text, a visible win after every step, keyboard friendly.
 */

interface Step {
  title: string;
  body: string;
}

const WORDS_PER_MIN = 200;
const CHUNK_WORDS = 160;

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;

/** Splits at ## headings; with too few headings, groups paragraphs into short chunks. */
export function splitSteps(md: string): Step[] {
  const parts = md.split(/\n(?=##\s)/);
  const steps: Step[] = [];
  for (const p of parts) {
    const m = p.match(/^##\s+(.+)\n?([\s\S]*)$/);
    if (m) steps.push({ title: m[1].replace(/[#*_`]/g, "").trim(), body: m[2].trim() });
    else if (p.trim()) steps.push({ title: "", body: p.trim() });
  }
  if (steps.length >= 3) {
    // A short intro line is folded into the first real step.
    if (!steps[0].title && words(steps[0].body) < 60 && steps.length > 1) {
      steps[1] = { ...steps[1], body: `${steps[0].body}\n\n${steps[1].body}` };
      steps.shift();
    }
    return steps;
  }
  // Few headings: chunk by paragraphs, never splitting a list or code block from its lead-in.
  const blocks = md.split(/\n{2,}/);
  const out: Step[] = [];
  let cur: string[] = [];
  let n = 0;
  for (const b of blocks) {
    cur.push(b);
    n += words(b);
    const leadIn = /:\s*$/.test(b.trim());
    if (n >= CHUNK_WORDS && !leadIn) {
      out.push({ title: "", body: cur.join("\n\n") });
      cur = [];
      n = 0;
    }
  }
  if (cur.length) {
    if (out.length && n < 50) out[out.length - 1].body += `\n\n${cur.join("\n\n")}`;
    else out.push({ title: "", body: cur.join("\n\n") });
  }
  return out;
}

export function StepLesson({ id, text, onDone, xp = 5 }: { id: string; text: string; onDone?: () => void; xp?: number }) {
  const steps = useMemo(() => splitSteps(text), [text]);
  const key = `folio:step:${id}`;
  const [at, setAt] = useState(() => Math.min(Number(localStorage.getItem(key) ?? 0) || 0, Math.max(0, steps.length - 1)));
  const [done, setDone] = useState(() => localStorage.getItem(`${key}:done`) === "1");
  const [all, setAll] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const nextBtn = useRef<HTMLButtonElement>(null);
  const n = steps.length;

  useEffect(() => {
    localStorage.setItem(key, String(at));
  }, [key, at]);

  const go = (i: number) => {
    setAt(Math.max(0, Math.min(n - 1, i)));
    requestAnimationFrame(() => {
      card.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      nextBtn.current?.focus({ preventScroll: true });
    });
  };

  const finish = () => {
    if (!done) {
      award(xp, "lesson", nextBtn.current);
      localStorage.setItem(`${key}:done`, "1");
      setDone(true);
    }
    onDone?.();
  };

  const next = () => (at < n - 1 ? go(at + 1) : finish());

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, textarea, select, summary")) return;
    if (e.key === "ArrowRight" || (e.key === " " && !(e.target as HTMLElement).closest("button"))) {
      e.preventDefault();
      next();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(at - 1);
    }
  };

  if (n <= 1 || all)
    return (
      <div className="step-all">
        {n > 1 && (
          <button className="btn small ghost" onClick={() => setAll(false)}>
            <ArrowRight aria-hidden="true" />
            Back to step by step
          </button>
        )}
        <Markdown text={text} />
      </div>
    );

  const left = steps.slice(at).reduce((s, x) => s + words(x.body), 0);
  const mins = Math.max(1, Math.round(left / WORDS_PER_MIN));
  const step = steps[at];
  const last = at === n - 1;

  return (
    <div className="step-lesson" onKeyDown={onKey}>
      <div className="step-top">
        <ol className="step-track" aria-label={`Step ${at + 1} of ${n}`}>
          {steps.map((s, i) => (
            <li key={i}>
              <button
                className={`step-seg ${i < at || (done && i <= at) ? "past" : ""} ${i === at ? "now" : ""}`}
                onClick={() => go(i)}
                aria-label={`Step ${i + 1}${s.title ? `: ${s.title}` : ""}`}
                aria-current={i === at ? "step" : undefined}
                title={s.title || `Step ${i + 1}`}
              />
            </li>
          ))}
        </ol>
        <span className="mono small faint step-meta">
          {at + 1}/{n} · {done && last ? "done" : `~${mins} min left`}
        </span>
        <button className="icon-btn" onClick={() => setAll(true)} aria-label="Show the whole lesson" title="Show the whole lesson">
          <List aria-hidden="true" />
        </button>
      </div>

      <div className="step-card" ref={card} key={at} aria-live="polite">
        {step.title && <h3 className="step-title">{step.title}</h3>}
        <Markdown text={step.body} />
      </div>

      <div className="step-actions">
        <button className="btn ghost small" onClick={() => go(at - 1)} disabled={at === 0} aria-label="Previous step">
          <ArrowLeft aria-hidden="true" />
        </button>
        {last && done ? (
          <span className="step-win">
            <Check aria-hidden="true" />
            Lesson done
            <button className="btn small ghost" onClick={() => go(0)}>
              <RotateCcw aria-hidden="true" />
              Start over
            </button>
          </span>
        ) : (
          <button ref={nextBtn} className="btn primary step-next" onClick={next}>
            {last ? (
              <>
                <Check aria-hidden="true" />
                Finish lesson
              </>
            ) : (
              <>
                Got it, next
                <ArrowRight aria-hidden="true" />
              </>
            )}
          </button>
        )}
        <span className="mono small faint step-keys">→ or Space for next · ← back</span>
      </div>
    </div>
  );
}
