import { Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { db, fmtCatalog, fmtCardNum, type DocRecord } from "../lib/db";
import { go, openDoc, type View } from "../lib/router";
import { getSettings, setSettings } from "../lib/settings";
import { truncate } from "../lib/text";
import { useDebounced } from "./ui";

interface Item {
  key: string;
  group: string;
  code: string;
  label: string;
  sub?: string;
  run: () => void;
}

const COMMANDS: { label: string; code: string; view: View; parts?: string[] }[] = [
  { label: "Today", code: "GO", view: "today" },
  { label: "Library", code: "GO", view: "library" },
  { label: "Add material", code: "ADD", view: "library", parts: ["add"] },
  { label: "Review due cards", code: "GO", view: "review" },
  { label: "Practice: quiz, exam, match", code: "GO", view: "practice" },
  { label: "Ask across all material", code: "GO", view: "ask" },
  { label: "Planner and exams", code: "GO", view: "planner" },
  { label: "Focus timer", code: "GO", view: "focus" },
  { label: "Progress", code: "GO", view: "progress" },
  { label: "Settings and API key", code: "GO", view: "settings" },
];

export function Palette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const [found, setFound] = useState<Item[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const dq = useDebounced(q.trim(), 140);

  useEffect(() => {
    if (open) {
      setQ("");
      setSel(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      const lower = dq.toLowerCase();
      const docs = await db.docs.toArray();
      const docById = new Map<string, DocRecord>(docs.map((d) => [d.id, d]));
      const out: Item[] = [];
      const docHits = docs
        .filter((d) => !lower || d.title.toLowerCase().includes(lower) || fmtCatalog(d.catalog).toLowerCase().replace(" ", "").includes(lower.replace(" ", "")))
        .sort((a, b) => b.openedAt - a.openedAt)
        .slice(0, lower ? 8 : 5);
      for (const d of docHits)
        out.push({ key: `d${d.id}`, group: "Documents", code: fmtCatalog(d.catalog), label: d.title, sub: `${d.pageCount} pages`, run: () => openDoc(d.id) });
      if (lower.length >= 3) {
        const pages = await db.pages.filter((p) => p.text.toLowerCase().includes(lower)).limit(8).toArray();
        for (const p of pages) {
          const d = docById.get(p.docId);
          if (!d) continue;
          const at = p.text.toLowerCase().indexOf(lower);
          const snippet = p.text.slice(Math.max(0, at - 50), at + 90).replace(/\s+/g, " ");
          out.push({
            key: `p${p.id}`,
            group: "In your pages",
            code: `P. ${p.n}`,
            label: d.title,
            sub: `…${snippet}…`,
            run: () => openDoc(d.id, "read", p.n),
          });
        }
        const cards = await db.cards.filter((c) => c.front.toLowerCase().includes(lower) || c.back.toLowerCase().includes(lower)).limit(6).toArray();
        for (const c of cards) {
          const d = c.docId ? docById.get(c.docId) : undefined;
          out.push({
            key: `c${c.id}`,
            group: "Cards",
            code: fmtCardNum(d?.catalog, c.num),
            label: truncate(c.front.replace(/\{\{|\}\}/g, ""), 90),
            sub: truncate(c.back, 90),
            run: () => (d ? openDoc(d.id, "cards") : go("review")),
          });
        }
      }
      for (const c of COMMANDS) {
        if (!lower || c.label.toLowerCase().includes(lower))
          out.push({ key: `g${c.label}`, group: "Go to", code: c.code, label: c.label, run: () => go(c.view, ...(c.parts ?? [])) });
      }
      if (!lower || "theme dark light white matte".includes(lower)) {
        const next = getSettings().theme === "matte" ? "white" : "matte";
        out.push({ key: "theme", group: "Go to", code: "SET", label: `Switch to ${next === "white" ? "white" : "matte"} theme`, run: () => setSettings({ theme: next }) });
      }
      if (lower && !out.length) {
        out.push({ key: "ask", group: "Ask", code: "ASK", label: `Ask your material: “${truncate(dq, 60)}”`, run: () => (location.hash = `#/ask?q=${encodeURIComponent(dq)}`) });
      } else if (lower.length >= 3) {
        out.push({ key: "ask", group: "Ask", code: "ASK", label: `Ask your material: “${truncate(dq, 60)}”`, run: () => (location.hash = `#/ask?q=${encodeURIComponent(dq)}`) });
      }
      if (!cancelled) {
        setFound(out);
        setSel(0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dq, open]);

  const grouped = useMemo(() => {
    const g: { name: string; items: (Item & { index: number })[] }[] = [];
    found.forEach((it, index) => {
      let grp = g.find((x) => x.name === it.group);
      if (!grp) g.push((grp = { name: it.group, items: [] }));
      grp.items.push({ ...it, index });
    });
    return g;
  }, [found]);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  if (!open) return null;
  const run = (it: Item | undefined) => {
    if (!it) return;
    onClose();
    it.run();
  };

  return createPortal(
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog palette" role="dialog" aria-modal="true" aria-label="Search and commands">
        <div className="palette-input">
          <Search aria-hidden="true" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search documents, pages, cards, or type a command"
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            aria-activedescendant={found[sel] ? `pi-${sel}` : undefined}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(found.length - 1, s + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === "Enter") {
                e.preventDefault();
                run(found[sel]);
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <kbd>Esc</kbd>
        </div>
        <ul className="palette-list" id="palette-list" role="listbox" ref={listRef}>
          {grouped.map((g) => (
            <li key={g.name} role="presentation">
              <div className="palette-group caps" role="presentation">
                {g.name}
              </div>
              <ul role="group" aria-label={g.name} style={{ listStyle: "none" }}>
                {g.items.map((it) => (
                  <li key={it.key} role="presentation">
                    <button
                      id={`pi-${it.index}`}
                      data-index={it.index}
                      role="option"
                      aria-selected={it.index === sel}
                      className="palette-item"
                      onMouseMove={() => setSel(it.index)}
                      onClick={() => run(it)}
                      tabIndex={-1}
                    >
                      <span className="cat faint">{it.code}</span>
                      <span style={{ minWidth: 0 }}>
                        <span className="main-line">{it.label}</span>
                        {it.sub && <span className="sub">{it.sub}</span>}
                      </span>
                      <span />
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
          {!found.length && <li className="palette-group">Nothing matches. Try fewer words.</li>}
        </ul>
        <div className="palette-foot keys">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd> move
          </span>
          <span>
            <kbd>Enter</kbd> open
          </span>
          <span>
            <kbd>Ctrl</kbd>
            <kbd>K</kbd> toggle
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
