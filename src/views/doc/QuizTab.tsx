import { useLiveQuery } from "dexie-react-hooks";
import { Play, Sparkles, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { EngineTag, Note, Working, confirmAction, errorText } from "../../components/ui";
import { db, uid, type QuestionType } from "../../lib/db";
import { makeQuiz, type PageRange } from "../../lib/engine";
import { go } from "../../lib/router";
import { fmtAgo, pct } from "../../lib/stats";
import { RangePicker, type ToolProps } from "./shared";

const TYPES: { id: QuestionType; label: string }[] = [
  { id: "mcq", label: "Multiple choice" },
  { id: "tf", label: "True or false" },
  { id: "fill", label: "Fill the blank" },
  { id: "short", label: "Written answer" },
];

export default function QuizTab({ doc, engineDoc }: ToolProps) {
  const quizzes = useLiveQuery(() => db.quizzes.where("docId").equals(doc.id).reverse().sortBy("createdAt"), [doc.id]) ?? [];
  const attempts = useLiveQuery(() => db.attempts.where("docId").equals(doc.id).toArray(), [doc.id]) ?? [];
  const [range, setRange] = useState<PageRange>({ from: 1, to: doc.pageCount });
  const [types, setTypes] = useState<QuestionType[]>(["mcq", "tf", "fill", "short"]);
  const [count, setCount] = useState(10);
  const [difficulty, setDifficulty] = useState<"mixed" | "easy" | "hard">("mixed");
  const [focus, setFocus] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const abort = useRef<AbortController | null>(null);

  const generate = async () => {
    if (!engineDoc || !types.length) return;
    setBusy(true);
    setErr("");
    abort.current = new AbortController();
    try {
      const r = await makeQuiz(engineDoc, { range, count, types, difficulty, focus: focus.trim() || undefined }, { onStatus: setStatus, signal: abort.current.signal });
      if (!r.value.length) {
        setErr("These pages did not yield questions. Try a wider page range or other question types.");
        return;
      }
      const id = uid();
      const whole = range.from === 1 && range.to === doc.pageCount;
      await db.quizzes.put({
        id,
        docId: doc.id,
        title: `${focus.trim() ? focus.trim() + ", " : ""}${whole ? "whole document" : `pages ${range.from}–${range.to}`}`,
        createdAt: Date.now(),
        source: r.engine,
        questions: r.value.map((q) => ({ ...q, id: uid() })),
      });
      go("practice", "run", id);
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  return (
    <div className="stack loose">
      <section className="stack">
        <h2 className="title tool-title">Quiz</h2>
        <fieldset className="field">
          <legend className="caps faint">Question types</legend>
          <div className="cluster" style={{ gap: 6 }}>
            {TYPES.map((t) => (
              <button
                key={t.id}
                type="button"
                className="btn small"
                aria-pressed={types.includes(t.id)}
                onClick={() => setTypes((x) => (x.includes(t.id) ? x.filter((y) => y !== t.id) : [...x, t.id]))}
              >
                {t.label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="gen-grid">
          <RangePicker pageCount={doc.pageCount} value={range} onChange={setRange} />
          <label className="field">
            <span className="caps faint">Questions</span>
            <select className="select" style={{ minHeight: 32 }} value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {[5, 10, 15, 20, 30].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="caps faint">Difficulty</span>
            <select className="select" style={{ minHeight: 32 }} value={difficulty} onChange={(e) => setDifficulty(e.target.value as typeof difficulty)}>
              <option value="mixed">Mixed</option>
              <option value="easy">Recall</option>
              <option value="hard">Application (needs Claude)</option>
            </select>
          </label>
          <label className="field" style={{ gridColumn: "1 / -1" }}>
            <span className="caps faint">Focus (optional)</span>
            <input className="input" value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. the forgetting curve" />
          </label>
        </div>
        {busy ? (
          <div className="stack tight">
            <Working label="Writing questions" status={status} />
            <button className="btn small" style={{ justifySelf: "start" }} onClick={() => abort.current?.abort()}>
              Stop
            </button>
          </div>
        ) : (
          <div>
            <button className="btn primary" onClick={generate} disabled={!engineDoc || !types.length}>
              <Sparkles aria-hidden="true" />
              Make a {count}-question quiz
            </button>
          </div>
        )}
        {err && <Note kind="error">{err}</Note>}
      </section>

      {quizzes.length > 0 && (
        <section className="stack" aria-labelledby="past-q">
          <h2 id="past-q" className="caps rule-head">
            Quizzes
            <span className="aside mono">{quizzes.length}</span>
          </h2>
          <ul className="rows">
            {quizzes.map((q) => {
              const mine = attempts.filter((a) => a.quizId === q.id);
              const best = mine.length ? Math.max(...mine.map((a) => a.score / Math.max(1, a.total))) : null;
              return (
                <li key={q.id} className="quiz-row">
                  <div className="stack tight" style={{ gap: 4, minWidth: 0 }}>
                    <span className="quiz-title">{q.questions.length} questions · {q.title}</span>
                    <span className="cluster mono faint" style={{ gap: 10 }}>
                      <span>{fmtAgo(q.createdAt)}</span>
                      <span>{best === null ? "Not taken" : `Best ${pct(best)} · ${mine.length} attempt${mine.length === 1 ? "" : "s"}`}</span>
                      <EngineTag engine={q.source} />
                    </span>
                  </div>
                  <span className="cluster" style={{ gap: 6 }}>
                    <button className="btn small" onClick={() => go("practice", "run", q.id)}>
                      <Play aria-hidden="true" />
                      {mine.length ? "Retake" : "Start"}
                    </button>
                    <button
                      className="icon-btn"
                      aria-label="Delete quiz"
                      onClick={async () => {
                        if (await confirmAction("Delete this quiz?", "Its questions and past scores are removed.")) {
                          await db.quizzes.delete(q.id);
                          await db.attempts.where("docId").equals(doc.id).filter((a) => a.quizId === q.id).delete();
                        }
                      }}
                    >
                      <Trash2 />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
