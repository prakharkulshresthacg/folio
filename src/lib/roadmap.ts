import { db, uid, type DocRecord, type Roadmap, type RoadmapCluster } from "./db";
import { fmtTime } from "./youtube";
import { loadEngineDoc, type EngineDoc } from "./engine";
import * as claude from "./engine/claude";
import * as off from "./engine/offline";
import { claudeOn } from "./settings";
import { capitalize, truncate, wordCount } from "./text";

/*
 * Roadmaps: a file or subject split into clusters of ideas to learn in order,
 * each with a short summary, a way to approach it, a time estimate and a
 * checkpoint question. Built by Claude when a key is set, otherwise offline
 * from the document's own structure.
 */

const running = new Set<string>();
const listeners = new Set<() => void>();
const live = new Map<string, string>();
export const roadmapStatus = (id: string) => live.get(id);
export function onRoadmapStatus(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function setStatus(id: string, s?: string) {
  if (s === undefined) live.delete(id);
  else live.set(id, s);
  listeners.forEach((l) => l());
}

export async function engineDocFor(docId: string | undefined): Promise<EngineDoc | null> {
  if (!docId) return null;
  const rec = await db.docs.get(docId);
  return rec ? loadEngineDoc(rec) : null;
}

export async function createRoadmap(opts: { docId?: string; subject: string; instructions?: string }): Promise<string> {
  if (!opts.docId && !claudeOn()) throw new Error("A roadmap for a subject with no file needs Claude. Add your API key in Settings, or upload a file.");
  const id = uid();
  await db.roadmaps.add({
    id,
    docId: opts.docId,
    subject: opts.subject || "Roadmap",
    instructions: opts.instructions?.trim() || undefined,
    overview: "",
    strategy: [],
    clusters: [],
    progress: {},
    engine: claudeOn() ? "claude" : "offline",
    status: "building",
    createdAt: Date.now(),
  });
  void build(id);
  return id;
}

export async function build(id: string): Promise<void> {
  if (running.has(id)) return;
  running.add(id);
  try {
    const rec = await db.roadmaps.get(id);
    if (!rec) return;
    await db.roadmaps.update(id, { status: "building", error: undefined });
    setStatus(id, "Reading the material…");
    const doc = await engineDocFor(rec.docId);
    if (rec.docId && !doc) throw new Error("The document for this roadmap was deleted.");
    let patch: Partial<Roadmap>;
    if (claudeOn()) {
      try {
        const { value, note } = await claude.buildRoadmap(doc, rec.subject === "Roadmap" ? "" : rec.subject, rec.instructions, { onStatus: (s) => setStatus(id, s) });
        patch = {
          subject: doc && (!rec.subject || rec.subject === doc.title) ? doc.title : value.subject || rec.subject,
          overview: value.overview,
          strategy: value.strategy,
          clusters: value.clusters.map(
            (c, i): RoadmapCluster => ({
              title: c.title,
              summary: c.summary,
              pages: doc && c.pageFrom > 0 ? { from: c.pageFrom, to: Math.max(c.pageFrom, c.pageTo) } : undefined,
              minutes: Math.max(5, c.minutes),
              keyIdeas: c.keyIdeas,
              approach: c.approach,
              checkpoint: c.checkpoint,
              checkpointAnswer: c.checkpointAnswer,
              level: c.level,
              dependsOn: c.dependsOn.filter((d) => d >= 0 && d < i),
            }),
          ),
          engine: "claude",
          note,
        };
      } catch (err) {
        const e = claude.toAIError(err);
        if (!doc) throw e;
        patch = { ...offlineRoadmap(doc, rec.docId ? (await db.docs.get(rec.docId))?.video : undefined), note: `${e.message} Built offline instead${rec.instructions ? ", so your instructions were not used" : ""}.` };
      }
    } else {
      patch = offlineRoadmap(doc!, rec.docId ? (await db.docs.get(rec.docId))?.video : undefined);
      if (rec.instructions) patch.note = "Built offline, which splits the file by its structure, so your instructions were not used. Add a Claude key in Settings, then press Rebuild with Claude.";
    }
    await db.roadmaps.update(id, { ...patch, status: "ready", progress: {} });
  } catch (err) {
    await db.roadmaps.update(id, { status: "error", error: err instanceof Error ? err.message : "Could not build the roadmap." });
  } finally {
    running.delete(id);
    setStatus(id, undefined);
  }
}

export async function markStaleRoadmaps(): Promise<void> {
  const stale = await db.roadmaps.filter((r) => r.status === "building" && !running.has(r.id)).toArray();
  for (const r of stale) await db.roadmaps.update(r.id, { status: "error", error: "Stopped when the page closed. Press Try again." });
}

/* ------------------------------------------------------------------ */
/* Offline                                                             */
/* ------------------------------------------------------------------ */

const MAX_CLUSTERS = 8;

/** Groups the document's sections into at most eight clusters of similar size. */
export function offlineRoadmap(doc: EngineDoc, video?: DocRecord["video"]): Partial<Roadmap> {
  const inv = off.inventory(doc);
  const words = (from: number, to: number) => inv.pages.filter((p) => p.n >= from && p.n <= to).reduce((n, p) => n + wordCount(p.text), 0);
  const secs = inv.sections.map((s) => ({ ...s, words: words(s.from, s.to) })).filter((s) => s.words > 0);
  if (!secs.length) {
    return {
      subject: doc.title,
      overview: "This file has too little readable text to plan offline. If it is a scanned PDF, add a Claude key in Settings.",
      strategy: [],
      clusters: [],
      engine: "offline",
    };
  }
  // Merge neighbouring sections until there are at most eight groups.
  let groups = secs.map((s) => [s]);
  while (groups.length > MAX_CLUSTERS) {
    let best = 0;
    let bestSize = Infinity;
    for (let i = 0; i < groups.length - 1; i++) {
      const size = [...groups[i], ...groups[i + 1]].reduce((n, s) => n + s.words, 0);
      if (size < bestSize) {
        bestSize = size;
        best = i;
      }
    }
    groups = [...groups.slice(0, best), [...groups[best], ...groups[best + 1]], ...groups.slice(best + 2)];
  }
  const total = groups.length;
  const clusters = groups.map((g, i): RoadmapCluster => {
    const from = g[0].from;
    const to = g[g.length - 1].to;
    const w = g.reduce((n, s) => n + s.words, 0);
    const bd = off.breakdown(doc, { from, to });
    const own = inv.phrases.filter((p) => inv.sentences.some((s) => s.page >= from && s.page <= to && s.text.toLowerCase().includes(p.phrase.toLowerCase())));
    const defs = inv.defs.filter((d) => d.page >= from && d.page <= to);
    const keyIdeas = [...new Set([...defs.map((d) => d.term), ...own.map((p) => p.phrase)])].slice(0, 5);
    const generic = (t: string) => /^(pages? \d|opening pages)/i.test(t);
    const title =
      generic(g[0].title) && keyIdeas.length
        ? capitalize(keyIdeas.slice(0, 2).join(" and "))
        : g.length === 1
          ? g[0].title
          : `${truncate(g[0].title, 40)} to ${truncate(g[g.length - 1].title, 40)}`;
    const minutes = Math.max(10, Math.round((w / 130) * 1.5 / 5) * 5);
    const t0 = video?.timed ? video.starts[from - 1] : undefined;
    const t1 = video?.timed ? video.starts[to] : undefined;
    const pageLabel = t0 !== undefined ? `the video from ${fmtTime(t0)} to ${t1 !== undefined ? fmtTime(t1) : "the end"}` : from === to ? `p. ${from}` : `pp. ${from}–${to}`;
    const level: RoadmapCluster["level"] = i < Math.ceil(total / 3) ? "foundation" : i < Math.ceil((2 * total) / 3) ? "core" : "advanced";
    const firstDef = defs[0];
    return {
      title,
      summary: truncate(bd.tldr || bd.sections[0]?.summary || "", 320),
      pages: { from, to },
      minutes,
      keyIdeas,
      approach: [
        t0 !== undefined ? `Watch ${pageLabel} once without pausing, for the shape.` : `Skim ${pageLabel}: read the headings and first lines to see the shape (2 min).`,
        keyIdeas.length ? `Read closely, and stop at each of these to say it in your own words: ${keyIdeas.slice(0, 3).join(", ")}.` : "Read closely, one section at a time, and say each idea back in your own words.",
        defs.length ? `Turn the ${defs.length} definition${defs.length === 1 ? "" : "s"} here into flashcards.` : "Write the three most important points on one card.",
        "Close the material and answer the checkpoint from memory. Reread only what you missed.",
      ],
      checkpoint: firstDef ? `What is ${firstDef.term}, and why does it matter here?` : `Explain the main idea of “${truncate(g[0].title, 60)}” without looking.`,
      checkpointAnswer: firstDef ? firstDef.definition : truncate(bd.tldr, 300),
      level,
      dependsOn: i > 0 ? [i - 1] : [],
    };
  });
  const minutes = clusters.reduce((n, c) => n + c.minutes, 0);
  return {
    subject: doc.title,
    overview: `${clusters.length} cluster${clusters.length === 1 ? "" : "s"}, about ${fmtMinutes(minutes)} in all, following the document's own order. ${truncate(off.breakdown(doc).tldr, 260)}`,
    strategy: [
      "Do the clusters in order: each one assumes the one before.",
      `Aim for one or two clusters a sitting (${fmtMinutes(Math.round(minutes / Math.max(1, Math.ceil(clusters.length / 2))))} or so), with a break between.`,
      "Start each sitting by answering the last cluster's checkpoint from memory.",
      "When every cluster is done, run a practice quiz on the whole document.",
    ],
    clusters,
    engine: "offline",
  };
}

/** Offline "Teach me": the cluster's pages, broken into small chunks. */
export function offlineLesson(doc: EngineDoc, c: RoadmapCluster): string {
  const range = c.pages ?? { from: doc.pages[0]?.n ?? 1, to: doc.pages[doc.pages.length - 1]?.n ?? 1 };
  const bd = off.breakdown(doc, range);
  const out: string[] = [`**After this cluster** you can explain ${c.keyIdeas.slice(0, 3).join(", ") || "its main ideas"} in your own words.`, ""];
  bd.sections.forEach((s, i) => {
    out.push(`## ${i + 1} · ${s.title.replace(/^\s*\d+(\.\d+)*[.)]?\s+/, "")}`, "", s.summary, "");
    s.points.slice(0, 4).forEach((p) => out.push(`- ${p}`));
    out.push("", `*In short:* ${truncate(s.summary.split(/(?<=[.!?])\s/)[0] ?? s.summary, 220)} (p. ${s.page})`, "");
  });
  if (bd.terms.length) {
    out.push("## Terms to know", "");
    bd.terms.slice(0, 8).forEach((t) => out.push(`- **${t.term}**: ${t.definition}${t.page ? ` (p. ${t.page})` : ""}`));
    out.push("");
  }
  out.push("## Check yourself", "");
  bd.examQuestions.slice(0, 3).forEach((q, i) => out.push(`${i + 1}. ${q}`));
  return out.join("\n");
}

export async function teach(r: Roadmap, index: number, onText: (t: string) => void, signal?: AbortSignal): Promise<void> {
  const c = r.clusters[index];
  const doc = await engineDocFor(r.docId);
  let lesson: string;
  let engine: RoadmapCluster["lessonEngine"] = "offline";
  if (claudeOn()) {
    try {
      lesson = await claude.teachCluster(doc, r.subject, c, r.clusters.map((x) => x.title), { signal, onText }, r.instructions);
      engine = "claude";
    } catch (err) {
      const e = claude.toAIError(err);
      if (e.kind === "aborted" || !doc) throw e;
      lesson = offlineLesson(doc, c);
    }
  } else if (doc) {
    lesson = offlineLesson(doc, c);
  } else throw new Error("Add your Claude API key in Settings to be taught this cluster.");
  const cur = await db.roadmaps.get(r.id);
  if (!cur) return;
  const clusters = cur.clusters.slice();
  clusters[index] = { ...clusters[index], lesson, lessonEngine: engine };
  await db.roadmaps.update(r.id, { clusters });
}

export const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);
