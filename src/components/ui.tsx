import { AlertTriangle, Info, X } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { CodeColor, Engine } from "../lib/db";
import { MEMORY_LABEL, MEMORY_ORDER } from "../lib/srs";
import type { MemoryCounts } from "../lib/stats";
import { totalOf } from "../lib/stats";

/* ------------------------------------------------------------------ */
/* Toasts                                                              */
/* ------------------------------------------------------------------ */

interface ToastItem {
  id: number;
  text: string;
  kind: "info" | "error";
  action?: { label: string; run: () => void };
}

let toasts: ToastItem[] = [];
let nextId = 1;
const toastListeners = new Set<() => void>();
const emit = () => toastListeners.forEach((l) => l());

export function toast(text: string, opts: { kind?: "info" | "error"; action?: ToastItem["action"]; ms?: number } = {}): void {
  const item: ToastItem = { id: nextId++, text, kind: opts.kind ?? "info", action: opts.action };
  toasts = [...toasts.slice(-3), item];
  emit();
  window.setTimeout(() => dismiss(item.id), opts.ms ?? (opts.kind === "error" ? 9000 : 5000));
}

function dismiss(id: number) {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

export function Toasts() {
  const list = useSyncExternalStore(
    (l) => {
      toastListeners.add(l);
      return () => toastListeners.delete(l);
    },
    () => toasts,
  );
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind === "error" ? "error" : ""}`}>
          <span className="grow">{t.text}</span>
          {t.action && (
            <button
              className="btn small"
              onClick={() => {
                t.action!.run();
                dismiss(t.id);
              }}
            >
              {t.action.label}
            </button>
          )}
          <button className="icon-btn" style={{ width: 28, height: 28 }} onClick={() => dismiss(t.id)} aria-label="Dismiss">
            <X />
          </button>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Confirm (destructive actions only)                                  */
/* ------------------------------------------------------------------ */

interface ConfirmReq {
  title: string;
  body: string;
  confirm: string;
  resolve: (ok: boolean) => void;
}

let pending: ConfirmReq | null = null;
const confirmListeners = new Set<() => void>();

export function confirmAction(title: string, body: string, confirm = "Delete"): Promise<boolean> {
  return new Promise((resolve) => {
    pending = { title, body, confirm, resolve };
    confirmListeners.forEach((l) => l());
  });
}

export function ConfirmHost() {
  const req = useSyncExternalStore(
    (l) => {
      confirmListeners.add(l);
      return () => confirmListeners.delete(l);
    },
    () => pending,
  );
  const okRef = useRef<HTMLButtonElement>(null);
  const close = (ok: boolean) => {
    req?.resolve(ok);
    pending = null;
    confirmListeners.forEach((l) => l());
  };
  useEffect(() => {
    if (!req) return;
    const prev = document.activeElement as HTMLElement | null;
    okRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req]);
  if (!req) return null;
  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && close(false)}>
      <div className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body">
        <div className="dialog-body">
          <h2 id="confirm-title" className="title" style={{ fontSize: "1rem" }}>
            {req.title}
          </h2>
          <p id="confirm-body" className="muted">
            {req.body}
          </p>
        </div>
        <div className="dialog-foot">
          <button className="btn" onClick={() => close(false)}>
            Cancel
          </button>
          <button ref={okRef} className="btn primary" onClick={() => close(true)}>
            {req.confirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

export function Working({ label, status }: { label: string; status?: string }) {
  return (
    <div className="working" role="status" aria-live="polite">
      <div className="between">
        <span className="caps">{label}</span>
        {status && <span className="mono faint">{status}</span>}
      </div>
      <div className="sweep" />
    </div>
  );
}

export function Note({ kind = "info", children }: { kind?: "info" | "warn" | "error"; children: ReactNode }) {
  return (
    <div className={`note ${kind === "info" ? "" : kind}`} role={kind === "error" ? "alert" : undefined}>
      {kind === "info" ? <Info /> : <AlertTriangle />}
      <div>{children}</div>
    </div>
  );
}

export function EngineTag({ engine }: { engine: Engine | "manual" }) {
  return <span className="tag">{engine === "claude" ? "Claude" : engine === "manual" ? "Yours" : "Offline engine"}</span>;
}

export function StateStrip({ counts, legend = true, compact = false }: { counts: MemoryCounts; legend?: boolean; compact?: boolean }) {
  const total = totalOf(counts);
  return (
    <div className="stack tight" style={{ gap: compact ? 6 : 10 }}>
      <div className={`strip ${total ? "" : "is-empty"}`} role="img" aria-label={total ? MEMORY_ORDER.map((k) => `${counts[k]} ${MEMORY_LABEL[k].toLowerCase()}`).join(", ") : "No cards yet"}>
        {total > 0 && MEMORY_ORDER.map((k) => (counts[k] ? <i key={k} className={k} style={{ flexGrow: counts[k] }} /> : null))}
      </div>
      {legend && (
        <div className="legend mono" style={{ fontSize: "0.68rem" }}>
          {total ? (
            MEMORY_ORDER.filter((k) => counts[k] > 0 || !compact).map((k) => (
              <span key={k}>
                <i className={k} />
                {counts[k]} {MEMORY_LABEL[k]}
              </span>
            ))
          ) : (
            <span>No cards yet</span>
          )}
        </div>
      )}
    </div>
  );
}

export function Swatch({ color }: { color?: CodeColor }) {
  return <span className={`swatch ${color ?? "grey"}`} aria-hidden="true" />;
}

/** A labelled number for readouts. */
export function Datum({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="caps">{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function download(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : "Something went wrong.";
}
