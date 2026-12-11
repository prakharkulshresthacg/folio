import { useSyncExternalStore } from "react";

/**
 * Reading aids for staying in flow. Stored on this device and applied as
 * classes on <html>, so every reading surface picks them up from CSS.
 */
export interface ReadPrefs {
  /** Dim everything except the paragraph you're on. */
  spot: boolean;
  /** Bold the start of each word so the eye jumps along the line. */
  bionic: boolean;
  /** Larger text, roomier lines, shorter line length. */
  big: boolean;
  /** Hide the sidebar and top bar. */
  zen: boolean;
}

const KEY = "folio:reading:v1";
const DEFAULTS: ReadPrefs = { spot: false, bionic: false, big: false, zen: false };
const listeners = new Set<() => void>();

function read(): ReadPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...(JSON.parse(raw) as Partial<ReadPrefs>), zen: false } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

let prefs = read();

function apply() {
  const c = document.documentElement.classList;
  c.toggle("fx-spot", prefs.spot);
  c.toggle("fx-bionic", prefs.bionic);
  c.toggle("fx-big", prefs.big);
  c.toggle("fx-zen", prefs.zen);
}
if (typeof document !== "undefined") apply();

export function setReading(patch: Partial<ReadPrefs>): void {
  prefs = { ...prefs, ...patch };
  // Zen is per visit: it is never restored on load, so the sidebar can't vanish unexpectedly.
  localStorage.setItem(KEY, JSON.stringify({ ...prefs, zen: false }));
  apply();
  listeners.forEach((l) => l());
}

export function useReading(): ReadPrefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && prefs.zen) setReading({ zen: false });
  });
}

const SKIP = new Set(["CODE", "PRE", "KBD", "SCRIPT", "STYLE", "BUTTON", "TEXTAREA", "INPUT"]);

/** Bold the first part of each word. Works on words in any script that has letters. */
export function bionicWord(w: string): [string, string] {
  const n = w.length <= 3 ? 1 : Math.ceil(w.length * 0.45);
  return [w.slice(0, n), w.slice(n)];
}

/** Rewrites text nodes in sanitised HTML to bold word starts, skipping code and maths. */
export function bionicHtml(html: string): string {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
  const root = doc.body.firstElementChild!;
  const walk = (el: Element) => {
    for (const node of [...el.childNodes]) {
      if (node.nodeType === 1) {
        const e = node as Element;
        if (SKIP.has(e.tagName) || e.classList.contains("katex") || e.tagName === "math") continue;
        walk(e);
      } else if (node.nodeType === 3 && node.textContent?.trim()) {
        const frag = doc.createDocumentFragment();
        for (const part of node.textContent.split(/(\p{L}[\p{L}\p{M}'’-]*)/u)) {
          if (!part) continue;
          if (/^\p{L}/u.test(part)) {
            const [a, b] = bionicWord(part);
            const s = doc.createElement("b");
            s.className = "bx";
            s.textContent = a;
            frag.append(s, b);
          } else frag.append(part);
        }
        node.replaceWith(frag);
      }
    }
  };
  walk(root);
  return root.innerHTML;
}
