import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_PAGES, SAMPLE_TITLE } from "../src/lib/sample";
import * as off from "../src/lib/engine/offline";
import { splitSentences, looselyEqual } from "../src/lib/text";
import type { EngineDoc } from "../src/lib/engine/types";

const doc: EngineDoc = {
  id: "sample", title: SAMPLE_TITLE, catalog: 1, pageCount: SAMPLE_PAGES.length, kind: "text",
  pages: SAMPLE_PAGES.map((t, i) => ({ n: i + 1, text: t.replace(/^# .*\n/, ""), headings: [t.match(/^# (.*)/)?.[1] ?? ""] })),
  outline: SAMPLE_PAGES.map((t, i) => ({ title: t.match(/^# (.*)/)?.[1] ?? "", page: i + 1, level: 1 })),
};
const all = { from: 1, to: doc.pageCount };

test("sentence splitter keeps abbreviations", () => {
  assert.deepEqual(splitSentences("Dr. Smith arrived. He saw e.g. cells. Then 3.5 mm grew."), ["Dr. Smith arrived.", "He saw e.g. cells.", "Then 3.5 mm grew."]);
});

test("loose answers", () => {
  assert.ok(looselyEqual("The spacing effect", "spacing effects"));
  assert.ok(!looselyEqual("interleaving", "spacing"));
});

test("breakdown + cards + quiz + ask", () => {
  const b = off.breakdown(doc, all);
  console.log("TLDR:", b.tldr);
  console.log("SECTIONS:", b.sections.map((s) => s.title + " → " + s.summary.slice(0, 90)));
  console.log("TERMS:", b.terms.slice(0, 14).map((t) => `${t.term} = ${t.definition.slice(0, 70)}`));
  assert.ok(b.sections.length === 6);
  const cards = off.makeCards(doc, { range: all, count: 20 });
  console.log("CARDS:", cards.map((c) => `[${c.kind}] ${c.front.slice(0, 80)} || ${c.back.slice(0, 60)} (p${c.page})`));
  assert.ok(cards.length >= 12);
  const quiz = off.makeQuiz(doc, { range: all, count: 12, types: ["mcq", "tf", "fill", "short"], difficulty: "mixed" });
  console.log("QUIZ:", quiz.map((q) => `[${q.type}] ${q.prompt.slice(0, 90)} | ${q.options ? q.options.join(" / ") : ""} | ans=${q.answer.slice(0, 40)}`));
  assert.ok(quiz.length >= 10);
  const a = off.ask({ question: "Why is re-reading less effective than testing?", history: [], mode: "answer", docs: [doc] });
  console.log("ASK:", a.text, a.citations.map((c) => c.page));
  assert.ok(a.citations.length > 0);
  const m = off.makeMap(doc);
  console.log("MAP:", m.children.map((c) => c.label + ": " + c.children.map((x) => x.label).join(", ")));
  const g = off.grade({ type: "short", prompt: "", topic: "Retrieval practice", answer: "Retrieval practice is the strategy of deliberately recalling information from memory instead of re-reading it" }, "recalling information from memory rather than reading again");
  console.log("GRADE:", g);
  const tb = off.teachBack(doc, "spacing effect", "Spreading study sessions out over time helps retention more than cramming.");
  console.log("TEACH:", tb);
});
