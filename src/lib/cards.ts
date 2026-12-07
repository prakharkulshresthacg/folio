import { db, fmtCardNum, uid, type Card, type DocRecord, type Engine } from "./db";
import type { GenCard } from "./engine/types";
import { emptyMemory } from "./srs";

async function nextNum(docId: string | undefined): Promise<number> {
  const existing = docId ? await db.cards.where("docId").equals(docId).toArray() : await db.cards.filter((c) => !c.docId).toArray();
  return existing.reduce((m, c) => Math.max(m, c.num), 0) + 1;
}

/** Save generated or hand-written cards, skipping fronts the document already has. */
export async function addCards(docId: string | undefined, cards: GenCard[], source: Engine | "manual"): Promise<number> {
  const existing = docId ? await db.cards.where("docId").equals(docId).toArray() : [];
  const seen = new Set(existing.map((c) => norm(c.front)));
  let num = await nextNum(docId);
  const now = Date.now();
  const rows: Card[] = [];
  for (const c of cards) {
    const k = norm(c.front);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    rows.push({ id: uid(), docId, num: num++, kind: c.kind, front: c.front, back: c.back, page: c.page, source, createdAt: now + rows.length, ...emptyMemory(now) });
  }
  if (rows.length) await db.cards.bulkAdd(rows);
  return rows.length;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9{}]+/g, " ").trim();

/** Tab-separated, one card per line: imports straight into Anki (Basic or Cloze note type). */
export function cardsToTsv(cards: Card[]): string {
  const clean = (s: string) => s.replace(/\t/g, " ").replace(/\r?\n/g, "<br>");
  return cards
    .map((c) => {
      if (c.kind === "cloze") {
        let i = 0;
        const front = c.front.replace(/\{\{([^}]+)\}\}/g, (_m, t: string) => `{{c${++i}::${t}}}`);
        return `${clean(front)}\t${clean(c.back)}`;
      }
      return `${clean(c.front)}\t${clean(c.back)}`;
    })
    .join("\n");
}

export function cardsToCsv(cards: Card[], docs: Map<string, DocRecord>): string {
  const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
  const head = "number,type,front,back,page,document";
  const lines = cards.map((c) => {
    const d = c.docId ? docs.get(c.docId) : undefined;
    return [fmtCardNum(d?.catalog, c.num), c.kind, c.front, c.back, c.page ?? "", d?.title ?? ""].map((x) => q(String(x))).join(",");
  });
  return [head, ...lines].join("\n");
}
