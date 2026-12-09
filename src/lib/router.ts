import { useSyncExternalStore } from "react";

export type View =
  | "today"
  | "library"
  | "doc"
  | "review"
  | "practice"
  | "ask"
  | "buddy"
  | "planner"
  | "focus"
  | "language"
  | "code"
  | "roadmap"
  | "progress"
  | "settings";

export interface Route {
  view: View;
  /** Path segments after the view, e.g. doc id and tab. */
  parts: string[];
  query: URLSearchParams;
}

const VIEWS: View[] = ["today", "library", "doc", "review", "practice", "ask", "buddy", "planner", "focus", "language", "code", "roadmap", "progress", "settings"];

function parse(hash: string): Route {
  const raw = hash.replace(/^#\/?/, "");
  const [path, qs = ""] = raw.split("?");
  const segs = path.split("/").filter(Boolean).map(decodeURIComponent);
  const view = (VIEWS as string[]).includes(segs[0]) ? (segs[0] as View) : "today";
  return { view, parts: segs.slice(1), query: new URLSearchParams(qs) };
}

let current = parse(location.hash);
const listeners = new Set<() => void>();
window.addEventListener("hashchange", () => {
  current = parse(location.hash);
  listeners.forEach((l) => l());
});

export function useRoute(): Route {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

export function href(view: View, ...parts: (string | number | undefined)[]): string {
  const p = parts.filter((x) => x !== undefined && x !== "").map((x) => encodeURIComponent(String(x)));
  return `#/${[view, ...p].join("/")}`;
}

export function go(view: View, ...parts: (string | number | undefined)[]): void {
  const next = href(view, ...parts);
  if (location.hash !== next) location.hash = next;
}

/** Open a document, optionally at a tab and page. */
export function openDoc(id: string, tab?: string, page?: number): void {
  const h = href("doc", id, tab ?? "read") + (page ? `?page=${page}` : "");
  if (location.hash === h) {
    // Same address: still jump, so citation clicks always land.
    window.dispatchEvent(new CustomEvent("folio:goto-page", { detail: { id, page } }));
  } else location.hash = h;
}
