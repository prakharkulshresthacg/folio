import { useLiveQuery } from "dexie-react-hooks";
import { award } from "../lib/game";
import { ArrowLeft, ArrowRight, Check, Clock, Layers, Play, RotateCcw, Shuffle, Sparkles, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EngineTag, Note, Working, confirmAction, errorText, toast } from "../components/ui";
import { addCards } from "../lib/cards";
import { db, fmtCatalog, uid, type Attempt, type AttemptDetail, type DocRecord, type Question, type QuestionType, type QuizSet } from "../lib/db";
import { grade, loadEngineDoc, makeQuiz, type GenCard, type GenQuestion, type Graded } from "../lib/engine";
import { useAttempts, useDocs, useExams } from "../lib/hooks";
import { go, href, openDoc, useRoute } from "../lib/router";
import { fmtAgo, fmtDuration, pct } from "../lib/stats";
import { Tex } from "../lib/math";

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export default function Practice() {
  const route = useRoute();
  const [sub, id] = route.parts;
  if (sub === "run" && id) return <Runner key={`${id}:${route.query.toString()}`} quizId={id} exam={route.query.get("mode") === "exam"} minutes={Number(route.query.get("min")) || 0} />;
  if (sub === "quiz" && id) return <QuickQuiz key={id} docId={id} />;
  if (sub === "exam") return <ExamSetup key={id ?? "new"} examId={id} />;
  if (sub === "match") return <Match key={id ?? "all"} docId={id} />;
  return <Hub />;
}

const shuffle = <T,>(a: T[]): T[] => {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [x[i], x[j]] = [x[j], x[i]];
  }
  return x;
};

const correctText = (q: Question): string =>
  q.type === "mcq" ? (q.options?.[Number(q.answer)] ?? q.answer) : q.type === "tf" ? (q.answer.toLowerCase() === "true" ? "True" : "False") : q.answer;

const givenText = (q: Question, given: string): string =>
  !given.trim() ? "No answer" : q.type === "mcq" ? (q.options?.[Number(given)] ?? given) : q.type === "tf" ? (given === "true" ? "True" : "False") : given;

function BackBar({ title, to = "practice" }: { title: string; to?: string }) {
  return (
    <header className="cluster practice-head">
      <a className="icon-btn" href={`#/${to}`} aria-label="Back">
        <ArrowLeft />
      </a>
      <h1 className="title">{title}</h1>
    </header>
  );
}

/* ------------------------------------------------------------------ */
/* Hub                                                                 */
/* ------------------------------------------------------------------ */

function Hub() {
  const docs = useDocs() ?? [];
  const quizzes = useLiveQuery(() => db.quizzes.orderBy("createdAt").reverse().limit(30).toArray(), []) ?? [];
  const attempts = useAttempts();
  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const ready = docs.filter((d) => d.status === "ready");
  const [pick, setPick] = useState("");
  const pickDoc = pick || ready[0]?.id || "";

  return (
    <div className="stack loose practice">
      <header className="view-head">
        <div>
          <h1 className="title">Practice</h1>
        <p className="muted measure">Testing yourself is the fastest way to remember. Pick a format.</p>
        </div>
      </header>

      <ol className="modes" role="list">
        <li className="mode">
          <span className="cat">P.01</span>
          <div className="stack tight">
            <h2 className="mode-title">Quiz</h2>
            <p className="muted">Multiple choice, true or false, fill the blank and written answers, with feedback after each one.</p>
          </div>
          <div className="cluster mode-act">
            {ready.length > 0 ? (
              <>
                <label className="sr-only" htmlFor="quiz-doc">
                  Document
                </label>
                <select id="quiz-doc" className="select" value={pickDoc} onChange={(e) => setPick(e.target.value)} style={{ maxWidth: 240 }}>
                  {ready.map((d) => (
                    <option key={d.id} value={d.id}>
                      {fmtCatalog(d.catalog)} · {d.title}
                    </option>
                  ))}
                </select>
                <button className="btn primary" onClick={() => go("practice", "quiz", pickDoc)} disabled={!pickDoc}>
                  <Sparkles aria-hidden="true" />
                  Quick quiz
                </button>
                <button className="btn" onClick={() => openDoc(pickDoc, "quiz")} disabled={!pickDoc}>
                  Custom
                </button>
              </>
            ) : (
              <a className="btn" href={href("library", "add")}>
                Add material first
              </a>
            )}
          </div>
        </li>
        <li className="mode">
          <span className="cat">P.02</span>
          <div className="stack tight">
            <h2 className="mode-title">Practice exam</h2>
            <p className="muted">A timed paper across several documents. No feedback until you hand it in, like the real thing.</p>
          </div>
          <div className="cluster mode-act">
            <a className="btn" href={href("practice", "exam")}>
              <Clock aria-hidden="true" />
              Set up an exam
            </a>
          </div>
        </li>
        <li className="mode">
          <span className="cat">P.03</span>
          <div className="stack tight">
            <h2 className="mode-title">Match</h2>
            <p className="muted">Pair each term with its definition against the clock. A quick warm-up before a session.</p>
          </div>
          <div className="cluster mode-act">
            <a className="btn" href={href("practice", "match", pickDoc || undefined)}>
              <Shuffle aria-hidden="true" />
              Play
            </a>
          </div>
        </li>
      </ol>

      {quizzes.length > 0 && (
        <section className="stack" aria-labelledby="pq-h">
          <h2 id="pq-h" className="caps rule-head">
            Your quizzes
            <span className="aside mono">{quizzes.length}</span>
          </h2>
          <ul className="rows">
            {quizzes.map((q) => {
              const mine = attempts.filter((a) => a.quizId === q.id);
              const best = mine.length ? Math.max(...mine.map((a) => a.score / Math.max(1, a.total))) : null;
              const d = q.docId ? docById.get(q.docId) : undefined;
              return (
                <li key={q.id} className="quiz-row">
                  <div className="stack tight" style={{ gap: 4, minWidth: 0 }}>
                    <span className="quiz-title">
                      {d && <span className="cat">{fmtCatalog(d.catalog)}</span>} {q.title}
                    </span>
                    <span className="cluster mono faint" style={{ gap: 10 }}>
                      <span>{q.questions.length} questions</span>
                      <span>{fmtAgo(q.createdAt)}</span>
                      <span>{best === null ? "Not taken" : `Best ${pct(best)}`}</span>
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
                        if (await confirmAction("Delete this quiz?", "Its questions and scores are removed.")) {
                          await db.quizzes.delete(q.id);
                          await db.attempts.filter((a) => a.quizId === q.id).delete();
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

      {attempts.length > 0 && (
        <section className="stack" aria-labelledby="pa-h">
          <h2 id="pa-h" className="caps rule-head">
            Recent results
          </h2>
          <ScoreTrail attempts={attempts.slice(0, 24).reverse()} />
        </section>
      )}
    </div>
  );
}

/** Last results as a row of bars: height is the score; labels stay visible. */
function ScoreTrail({ attempts }: { attempts: Attempt[] }) {
  return (
    <figure className="trail" aria-label="Recent practice scores, oldest first">
      <div className="trail-bars">
        {attempts.map((a) => {
          const s = a.score / Math.max(1, a.total);
          return (
            <span key={a.id} className={`trail-bar ${s >= 0.8 ? "hi" : s >= 0.5 ? "mid" : "lo"}`} style={{ height: `${Math.max(4, s * 100)}%` }} title={`${a.mode} · ${pct(s)} · ${fmtAgo(a.at)}`} />
          );
        })}
      </div>
      <figcaption className="cluster mono faint" style={{ gap: 14 }}>
        <span>
          Last {attempts.length}: average {pct(attempts.reduce((s, a) => s + a.score / Math.max(1, a.total), 0) / attempts.length)}
        </span>
        <span>
          <i className="trail-key hi" /> 80%+
        </span>
        <span>
          <i className="trail-key mid" /> 50–79%
        </span>
        <span>
          <i className="trail-key lo" /> under 50%
        </span>
      </figcaption>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Quick quiz: one click from a plan task to a running quiz             */
/* ------------------------------------------------------------------ */

function QuickQuiz({ docId }: { docId: string }) {
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    let alive = true;
    abort.current = new AbortController();
    (async () => {
      try {
        const doc = await db.docs.get(docId);
        if (!doc) throw new Error("That document is no longer in your library.");
        if (doc.status !== "ready") throw new Error("That document is still being processed.");
        const ed = await loadEngineDoc(doc);
        const r = await makeQuiz(
          ed,
          { range: { from: 1, to: doc.pageCount }, count: 10, types: ["mcq", "tf", "fill", "short"], difficulty: "mixed" },
          { onStatus: (s) => alive && setStatus(s), signal: abort.current!.signal },
        );
        if (!alive) return;
        if (!r.value.length) throw new Error("This document did not yield questions. Try a custom quiz on a specific page range.");
        const id = uid();
        await db.quizzes.put({ id, docId, title: "Quick quiz, whole document", createdAt: Date.now(), source: r.engine, questions: r.value.map((q) => ({ ...q, id: uid() })) });
        if (r.note) toast(r.note);
        location.replace(href("practice", "run", id));
      } catch (e) {
        if (alive && (e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
      }
    })();
    return () => {
      alive = false;
      abort.current?.abort();
    };
  }, [docId]);

  return (
    <div className="stack practice-run">
      <BackBar title="Quick quiz" />
      {err ? <Note kind="error">{err}</Note> : <Working label="Writing 10 questions" status={status} />}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Exam setup                                                          */
/* ------------------------------------------------------------------ */

function ExamSetup({ examId }: { examId?: string }) {
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");
  const exams = useExams();
  const exam = exams.find((e) => e.id === examId);
  const [chosen, setChosen] = useState<string[] | null>(null);
  const [count, setCount] = useState(20);
  const [minutes, setMinutes] = useState(30);
  const [types, setTypes] = useState<QuestionType[]>(["mcq", "tf", "fill", "short"]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const abort = useRef<AbortController | null>(null);
  const picked = chosen ?? (exam ? exam.docIds.filter((id) => docs.some((d) => d.id === id)) : docs.slice(0, 1).map((d) => d.id));

  const build = async () => {
    if (!picked.length) return;
    setBusy(true);
    setErr("");
    abort.current = new AbortController();
    try {
      const sel = docs.filter((d) => picked.includes(d.id));
      const totalPages = sel.reduce((s, d) => s + d.pageCount, 0);
      const all: GenQuestion[] = [];
      let engine: "offline" | "claude" = "claude";
      for (const [i, d] of sel.entries()) {
        setStatus(`${fmtCatalog(d.catalog)} · ${i + 1} of ${sel.length}`);
        const share = Math.max(2, Math.round((count * d.pageCount) / Math.max(1, totalPages)));
        const ed = await loadEngineDoc(d);
        const r = await makeQuiz(ed, { range: { from: 1, to: d.pageCount }, count: share, types, difficulty: "mixed" }, { signal: abort.current.signal });
        if (r.engine === "offline") engine = "offline";
        all.push(...r.value.map((q) => ({ ...q, topic: q.topic })));
      }
      if (!all.length) throw new Error("These documents did not yield questions. Try other question types.");
      const qs = shuffle(all).slice(0, count);
      const id = uid();
      await db.quizzes.put({
        id,
        docId: sel.length === 1 ? sel[0].id : undefined,
        title: exam ? `Practice exam: ${exam.title}` : `Practice exam, ${sel.length} document${sel.length === 1 ? "" : "s"}`,
        createdAt: Date.now(),
        source: engine,
        questions: qs.map((q) => ({ ...q, id: uid() })),
      });
      location.hash = `${href("practice", "run", id)}?mode=exam&min=${minutes}`;
    } catch (e) {
      if ((e as { kind?: string }).kind !== "aborted") setErr(errorText(e));
    } finally {
      setBusy(false);
      setStatus("");
    }
  };

  return (
    <div className="stack loose practice-run">
      <BackBar title={exam ? `Practice exam: ${exam.title}` : "Practice exam"} />
      {docs.length === 0 ? (
        <Note>Add a document to your library first.</Note>
      ) : (
        <>
          <fieldset className="field">
            <legend className="caps">Documents</legend>
            <ul className="rows">
              {docs.map((d) => (
                <li key={d.id}>
                  <label className="check row-check">
                    <input
                      type="checkbox"
                      checked={picked.includes(d.id)}
                      onChange={(e) => setChosen(e.target.checked ? [...picked, d.id] : picked.filter((x) => x !== d.id))}
                    />
                    <span className="cat">{fmtCatalog(d.catalog)}</span>
                    <span className="grow">{d.title}</span>
                    <span className="mono faint">{d.pageCount} pp.</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          <div className="gen-grid">
            <label className="field">
              <span className="caps">Questions</span>
              <select
                className="select"
                value={count}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setCount(n);
                  setMinutes(Math.round(n * 1.5));
                }}
              >
                {[10, 20, 30, 40].map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="caps">Time limit</span>
              <select className="select" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                {[0, 10, 15, 20, 30, 45, 60, 90].map((n) => (
                  <option key={n} value={n}>
                    {n ? `${n} min` : "No limit"}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className="field">
            <legend className="caps">Question types</legend>
            <div className="cluster" style={{ gap: 6 }}>
              {(
                [
                  ["mcq", "Multiple choice"],
                  ["tf", "True or false"],
                  ["fill", "Fill the blank"],
                  ["short", "Written answer"],
                ] as const
              ).map(([t, label]) => (
                <button key={t} type="button" className="btn small" aria-pressed={types.includes(t)} onClick={() => setTypes((x) => (x.includes(t) ? x.filter((y) => y !== t) : [...x, t]))}>
                  {label}
                </button>
              ))}
            </div>
          </fieldset>
          {busy ? (
            <div className="stack tight">
              <Working label="Writing the paper" status={status} />
              <button className="btn small" style={{ justifySelf: "start" }} onClick={() => abort.current?.abort()}>
                Stop
              </button>
            </div>
          ) : (
            <div>
              <button className="btn primary" onClick={build} disabled={!picked.length || !types.length}>
                <Clock aria-hidden="true" />
                Start a {count}-question exam
              </button>
            </div>
          )}
          {err && <Note kind="error">{err}</Note>}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Runner: quiz (feedback each question) and exam (feedback at the end) */
/* ------------------------------------------------------------------ */

interface Answer {
  given: string;
  graded?: Graded;
  engine?: "offline" | "claude";
}

function Runner({ quizId, exam, minutes }: { quizId: string; exam: boolean; minutes: number }) {
  const quiz = useLiveQuery(async () => (await db.quizzes.get(quizId)) ?? null, [quizId]);
  const [only, setOnly] = useState<string[] | null>(null);
  const [round, setRound] = useState(0);

  if (quiz === undefined) return <Working label="Loading quiz" />;
  if (quiz === null)
    return (
      <div className="stack practice-run">
        <BackBar title="Quiz" />
        <Note kind="error">This quiz was deleted.</Note>
      </div>
    );

  const questions = only ? quiz.questions.filter((q) => only.includes(q.id)) : quiz.questions;
  return (
    <Session
      key={round}
      quiz={quiz}
      questions={questions}
      exam={exam}
      minutes={minutes}
      onRetry={(ids) => {
        setOnly(ids);
        setRound((r) => r + 1);
      }}
    />
  );
}

function Session({ quiz, questions, exam, minutes, onRetry }: { quiz: QuizSet; questions: Question[]; exam: boolean; minutes: number; onRetry: (ids: string[] | null) => void }) {
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [phase, setPhase] = useState<"run" | "grading" | "done">("run");
  const [gradeStatus, setGradeStatus] = useState("");
  const [checking, setChecking] = useState(false);
  const started = useRef(Date.now());
  const [now, setNow] = useState(Date.now());
  const finished = useRef(false);
  const deadline = exam && minutes ? started.current + minutes * 60_000 : 0;

  useEffect(() => {
    if (!deadline || phase !== "run") return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [deadline, phase]);

  const save = useCallback(
    async (final: Record<string, Answer>) => {
      if (finished.current) return;
      finished.current = true;
      const details: AttemptDetail[] = questions.map((q) => ({
        qid: q.id,
        given: final[q.id]?.given ?? "",
        correct: !!final[q.id]?.graded?.correct,
        score: final[q.id]?.graded?.score ?? 0,
        feedback: final[q.id]?.graded?.feedback,
      }));
      const score = Math.round(details.reduce((s, d) => s + d.score, 0) * 100) / 100;
      const ms = Date.now() - started.current;
      await db.attempts.add({ id: uid(), quizId: quiz.id, docId: quiz.docId, mode: exam ? "exam" : "quiz", at: Date.now(), ms, score, total: questions.length, details });
      await db.sessions.add({ id: uid(), kind: "quiz", start: started.current, end: Date.now(), minutes: Math.round(ms / 60_000), docId: quiz.docId });
      award(5 + details.filter((d) => d.correct).length * 5, "quiz");
    },
    [questions, quiz.id, quiz.docId, exam],
  );

  const handIn = useCallback(async () => {
    setPhase("grading");
    const out = { ...answers };
    for (const [i, q] of questions.entries()) {
      const a = out[q.id] ?? { given: "" };
      if (!a.graded) {
        setGradeStatus(`${i + 1} of ${questions.length}`);
        try {
          const r = await grade(q, a.given);
          out[q.id] = { ...a, graded: r.value, engine: r.engine };
        } catch {
          out[q.id] = { ...a, graded: { score: 0, correct: false, feedback: "Could not be graded." } };
        }
      }
    }
    setAnswers(out);
    await save(out);
    setPhase("done");
  }, [answers, questions, save]);

  // Time up hands the paper in.
  useEffect(() => {
    if (deadline && phase === "run" && now >= deadline) handIn();
  }, [now, deadline, phase, handIn]);

  const q = questions[idx];
  const a = q ? answers[q.id] : undefined;
  const setGiven = (qid: string, given: string) => setAnswers((x) => ({ ...x, [qid]: { ...x[qid], given } }));

  const check = async (given?: string) => {
    if (!q) return;
    const g = given ?? a?.given ?? "";
    setChecking(true);
    try {
      const r = await grade(q, g);
      setAnswers((x) => ({ ...x, [q.id]: { given: g, graded: r.value, engine: r.engine } }));
    } finally {
      setChecking(false);
    }
  };

  const next = async () => {
    if (idx + 1 < questions.length) setIdx(idx + 1);
    else {
      await save(answers);
      setPhase("done");
    }
  };

  // Keyboard: 1-4 pick options, Enter moves on once graded.
  useEffect(() => {
    if (exam || phase !== "run" || !q) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (a?.graded && e.key === "Enter") {
        e.preventDefault();
        next();
        return;
      }
      if (a?.graded || checking) return;
      if (q.type === "mcq") {
        const n = Number(e.key) - 1;
        if (n >= 0 && n < (q.options?.length ?? 0)) check(String(n));
      } else if (q.type === "tf") {
        if (e.key === "t" || e.key === "1") check("true");
        if (e.key === "f" || e.key === "2") check("false");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!questions.length)
    return (
      <div className="stack practice-run">
        <BackBar title={quiz.title} />
        <Note>No questions left to practise.</Note>
      </div>
    );

  if (phase === "grading") {
    return (
      <div className="stack practice-run">
        <BackBar title={quiz.title} />
        <Working label="Marking your paper" status={gradeStatus} />
      </div>
    );
  }

  if (phase === "done") return <Results quiz={quiz} questions={questions} answers={answers} ms={Date.now() - started.current} exam={exam} onRetry={onRetry} />;

  if (exam) {
    const left = deadline ? Math.max(0, deadline - now) : 0;
    const answered = questions.filter((x) => answers[x.id]?.given?.trim()).length;
    return (
      <div className="stack loose practice-run">
        <header className="between practice-head exam-head">
          <h1 className="title">{quiz.title}</h1>
          <span className="cluster" style={{ gap: 14 }}>
            <span className="mono faint">
              {answered} / {questions.length} answered
            </span>
            {deadline > 0 && (
              <span className={`mono timer ${left < 60_000 ? "low" : ""}`} role="timer" aria-live={left < 60_000 ? "assertive" : "off"}>
                {String(Math.floor(left / 60_000)).padStart(2, "0")}:{String(Math.floor((left % 60_000) / 1000)).padStart(2, "0")}
              </span>
            )}
          </span>
        </header>
        <ol className="exam-paper" role="list">
          {questions.map((x, i) => (
            <li key={x.id} className="exam-item">
              <QuestionBody q={x} n={i + 1} given={answers[x.id]?.given ?? ""} onGiven={(g) => setGiven(x.id, g)} />
            </li>
          ))}
        </ol>
        <div className="cluster">
          <button
            className="btn primary"
            onClick={async () => {
              if (answered < questions.length && !(await confirmAction("Hand in now?", `${questions.length - answered} question${questions.length - answered === 1 ? " is" : "s are"} unanswered.`, "Hand in"))) return;
              handIn();
            }}
          >
            <Check aria-hidden="true" />
            Hand in
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="stack loose practice-run">
      <header className="between practice-head">
        <div className="cluster" style={{ gap: 10, minWidth: 0 }}>
          <a className="icon-btn" href={href("practice")} aria-label="Leave quiz">
            <ArrowLeft />
          </a>
          <h1 className="title quiz-run-title">{quiz.title}</h1>
        </div>
        <span className="mono faint">
          {idx + 1} / {questions.length}
        </span>
      </header>
      <div className="meter" aria-hidden="true">
        <i style={{ width: `${((idx + (a?.graded ? 1 : 0)) / questions.length) * 100}%` }} />
      </div>
      <section className="quiz-card" aria-live="polite">
        <QuestionBody q={q} n={idx + 1} given={a?.given ?? ""} onGiven={(g) => setGiven(q.id, g)} graded={a?.graded} onPick={(g) => !a?.graded && !checking && check(g)} />
        {a?.graded ? (
          <div className={`verdict ${a.graded.correct ? "ok" : "off"}`}>
            <p className="verdict-head">
              {a.graded.correct ? <Check aria-hidden="true" /> : <X aria-hidden="true" />}
              <strong>{a.graded.correct ? "Correct" : q.type === "short" && a.graded.score > 0 ? `Partly right · ${pct(a.graded.score)}` : "Not quite"}</strong>
            </p>
            <p>{a.graded.feedback}</p>
            {(q.type === "short" || (!a.graded.correct && q.type !== "mcq")) && (
              <p className="muted">
                <span className="caps">Reference</span> {correctText(q)}
              </p>
            )}
            {q.explanation && q.type !== "short" && <p className="muted"><Tex text={q.explanation} /></p>}
            <div className="cluster">
              <button className="btn primary" onClick={next} autoFocus>
                {idx + 1 < questions.length ? "Next" : "See results"}
                <ArrowRight aria-hidden="true" />
              </button>
              {quiz.docId && q.page && (
                <button className="btn" onClick={() => openDoc(quiz.docId!, "read", q.page)}>
                  Read page {q.page}
                </button>
              )}
              {a.engine === "claude" && <EngineTag engine="claude" />}
            </div>
          </div>
        ) : q.type === "fill" || q.type === "short" ? (
          <div className="cluster">
            <button className="btn primary" onClick={() => check()} disabled={checking || !(a?.given ?? "").trim()}>
              {checking ? "Checking…" : "Check"}
            </button>
            <button className="btn ghost" onClick={() => check("")} disabled={checking}>
              I don't know
            </button>
          </div>
        ) : (
          <p className="mono faint">{q.type === "mcq" ? "Press 1–4 or click an option." : "Press T or F, or click."}</p>
        )}
      </section>
    </div>
  );
}

function QuestionBody({
  q,
  n,
  given,
  onGiven,
  graded,
  onPick,
}: {
  q: Question;
  n: number;
  given: string;
  onGiven: (g: string) => void;
  graded?: Graded;
  onPick?: (g: string) => void;
}) {
  const pick = onPick ?? onGiven;
  const typeLabel = { mcq: "Multiple choice", tf: "True or false", fill: "Fill the blank", short: "Written answer" }[q.type];
  return (
    <div className="stack">
      <p className="q-meta mono faint">
        <span>Q{String(n).padStart(2, "0")}</span>
        <span>{typeLabel}</span>
        {q.page ? <span>p.{q.page}</span> : null}
      </p>
      <p className="q-prompt"><Tex text={q.prompt} /></p>
      {q.type === "mcq" && (
        <div className="options" role="radiogroup" aria-label="Options">
          {q.options?.map((o, i) => {
            const isPicked = given === String(i);
            const state = graded ? (String(i) === q.answer ? "right" : isPicked ? "wrong" : "") : isPicked ? "picked" : "";
            return (
              <button key={i} role="radio" aria-checked={isPicked} className={`option ${state}`} onClick={() => pick(String(i))} disabled={!!graded}>
                <span className="mono opt-key">{String.fromCharCode(65 + i)}</span>
                <Tex text={o} />
              </button>
            );
          })}
        </div>
      )}
      {q.type === "tf" && (
        <div className="options tf" role="radiogroup" aria-label="True or false">
          {(["true", "false"] as const).map((v) => {
            const isPicked = given === v;
            const state = graded ? (v === q.answer.toLowerCase() ? "right" : isPicked ? "wrong" : "") : isPicked ? "picked" : "";
            return (
              <button key={v} role="radio" aria-checked={isPicked} className={`option ${state}`} onClick={() => pick(v)} disabled={!!graded}>
                <span className="mono opt-key">{v === "true" ? "T" : "F"}</span>
                <span>{v === "true" ? "True" : "False"}</span>
              </button>
            );
          })}
        </div>
      )}
      {q.type === "fill" && (
        <input
          className="input"
          value={given}
          onChange={(e) => onGiven(e.target.value)}
          placeholder="The missing word or phrase"
          disabled={!!graded}
          aria-label="Your answer"
          onKeyDown={(e) => e.key === "Enter" && onPick && given.trim() && onPick(given)}
        />
      )}
      {q.type === "short" && (
        <textarea className="textarea" value={given} onChange={(e) => onGiven(e.target.value)} placeholder="Answer in two or three sentences" disabled={!!graded} aria-label="Your answer" style={{ minHeight: 110 }} />
      )}
    </div>
  );
}

function Results({
  quiz,
  questions,
  answers,
  ms,
  exam,
  onRetry,
}: {
  quiz: QuizSet;
  questions: Question[];
  answers: Record<string, Answer>;
  ms: number;
  exam: boolean;
  onRetry: (ids: string[] | null) => void;
}) {
  const score = questions.reduce((s, q) => s + (answers[q.id]?.graded?.score ?? 0), 0);
  const ratio = score / Math.max(1, questions.length);
  const wrong = questions.filter((q) => !answers[q.id]?.graded?.correct);
  const [made, setMade] = useState(false);

  const toCards = async () => {
    const cards: GenCard[] = wrong.map((q) => {
      if (q.type === "fill" && /_{3,}/.test(q.prompt)) return { kind: "cloze", front: q.prompt.replace(/_{3,}/, `{{${q.answer}}}`), back: q.answer, page: q.page };
      if (q.type === "tf") return { kind: "basic", front: `True or false: ${q.prompt}`, back: `${correctText(q)}. ${q.explanation ?? ""}`.trim(), page: q.page };
      return { kind: "basic", front: q.prompt, back: correctText(q), page: q.page };
    });
    const n = await addCards(quiz.docId, cards, quiz.source);
    setMade(true);
    toast(n ? `${n} card${n === 1 ? "" : "s"} added to your reviews.` : "Those cards already exist.");
  };

  return (
    <div className="stack loose practice-run">
      <BackBar title={quiz.title} />
      <div className="stack tight">
        <p className="display result-score">{pct(ratio)}</p>
        <p className="muted">
          {Math.round(score * 10) / 10} of {questions.length} · {fmtDuration(Math.max(1, ms / 60_000))}
          {exam ? " · practice exam" : ""}
        </p>
      </div>
      <div className="cluster">
        {wrong.length > 0 && (
          <>
            <button className="btn primary" onClick={() => onRetry(wrong.map((q) => q.id))}>
              <RotateCcw aria-hidden="true" />
              Retry the {wrong.length} I missed
            </button>
            <button className="btn" onClick={toCards} disabled={made}>
              <Layers aria-hidden="true" />
              {made ? "Added to reviews" : "Turn mistakes into flashcards"}
            </button>
          </>
        )}
        <button className="btn" onClick={() => onRetry(null)}>
          Retake all
        </button>
        <a className="btn ghost" href={href("practice")}>
          Done
        </a>
      </div>
      <ol className="result-list" role="list">
        {questions.map((q, i) => {
          const a = answers[q.id];
          const ok = !!a?.graded?.correct;
          return (
            <li key={q.id} className={`result ${ok ? "ok" : "off"}`}>
              <p className="q-meta mono faint">
                <span>Q{String(i + 1).padStart(2, "0")}</span>
                <span className={ok ? "res-ok" : "res-off"}>{ok ? "Correct" : a?.graded && a.graded.score > 0 ? `Partly · ${pct(a.graded.score)}` : "Missed"}</span>
                {q.page && quiz.docId ? (
                  <button className="page-link mono" onClick={() => openDoc(quiz.docId!, "read", q.page)}>
                    p.{q.page}
                  </button>
                ) : null}
              </p>
              <p className="q-prompt small"><Tex text={q.prompt} /></p>
              <dl className="res-ans">
                <div>
                  <dt className="caps">You</dt>
                  <dd>{givenText(q, a?.given ?? "")}</dd>
                </div>
                {!ok && (
                  <div>
                    <dt className="caps">Answer</dt>
                    <dd>{correctText(q)}</dd>
                  </div>
                )}
              </dl>
              {a?.graded?.feedback && !ok && <p className="muted small">{a.graded.feedback}</p>}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Match                                                               */
/* ------------------------------------------------------------------ */

interface Pair {
  id: string;
  term: string;
  def: string;
}

const ROUND = 6;

function Match({ docId }: { docId?: string }) {
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");
  const source = useLiveQuery(async () => {
    const bds = docId ? [await db.breakdowns.get(docId)].filter(Boolean) : await db.breakdowns.toArray();
    const fromTerms: Pair[] = bds.flatMap((b) => b!.terms.map((t, i) => ({ id: `${b!.docId}:t${i}`, term: t.term, def: t.definition })));
    const cards = docId ? await db.cards.where("docId").equals(docId).toArray() : await db.cards.toArray();
    const fromCards: Pair[] = cards
      .filter((c) => c.kind === "basic" && !c.suspended && c.front.length <= 120 && c.back.length <= 160)
      .map((c) => ({ id: c.id, term: c.front, def: c.back }));
    const seen = new Set<string>();
    return [...fromTerms, ...fromCards].filter((p) => {
      const k = p.term.toLowerCase();
      if (seen.has(k) || !p.def.trim()) return false;
      seen.add(k);
      return true;
    });
  }, [docId]);
  const [game, setGame] = useState(0);
  const pairs = useMemo(() => (source ? shuffle(source).slice(0, ROUND) : []), [source, game]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="stack loose practice-run">
      <BackBar title="Match" />
      <div className="cluster">
        <label className="sr-only" htmlFor="match-doc">
          Source
        </label>
        <select id="match-doc" className="select" value={docId ?? ""} onChange={(e) => go("practice", "match", e.target.value || undefined)} style={{ maxWidth: 320 }}>
          <option value="">All documents</option>
          {docs.map((d: DocRecord) => (
            <option key={d.id} value={d.id}>
              {fmtCatalog(d.catalog)} · {d.title}
            </option>
          ))}
        </select>
      </div>
      {source === undefined ? (
        <Working label="Gathering terms" />
      ) : source.length < 3 ? (
        <Note>
          Match needs at least three terms. Run a breakdown on a document (it collects the key terms) or make some flashcards first.
        </Note>
      ) : (
        <MatchBoard key={game} pairs={pairs} docId={docId} onAgain={() => setGame((g) => g + 1)} />
      )}
    </div>
  );
}

function MatchBoard({ pairs, docId, onAgain }: { pairs: Pair[]; docId?: string; onAgain: () => void }) {
  const left = useMemo(() => shuffle(pairs), [pairs]);
  const right = useMemo(() => shuffle(pairs), [pairs]);
  const [sel, setSel] = useState<{ side: "l" | "r"; id: string } | null>(null);
  const [matched, setMatched] = useState<string[]>([]);
  const [miss, setMiss] = useState<{ l: string; r: string } | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [start, setStart] = useState<number | null>(null);
  const [end, setEnd] = useState<number | null>(null);
  const [tick, setTick] = useState(Date.now());

  useEffect(() => {
    if (!start || end) return;
    const t = window.setInterval(() => setTick(Date.now()), 200);
    return () => window.clearInterval(t);
  }, [start, end]);

  const choose = (side: "l" | "r", id: string) => {
    if (matched.includes(id) || end) return;
    if (!start) setStart(Date.now());
    setMiss(null);
    if (!sel || sel.side === side) {
      setSel({ side, id });
      return;
    }
    const l = side === "l" ? id : sel.id;
    const r = side === "r" ? id : sel.id;
    if (l === r) {
      const m = [...matched, l];
      setMatched(m);
      if (m.length === pairs.length) {
        const t = Date.now();
        setEnd(t);
        db.attempts.add({
          id: uid(),
          docId,
          mode: "match",
          at: t,
          ms: t - (start ?? t),
          score: Math.max(0, pairs.length - mistakes),
          total: pairs.length,
          details: [],
        });
      }
    } else {
      setMistakes((x) => x + 1);
      setMiss({ l, r });
    }
    setSel(null);
  };

  const secs = start ? ((end ?? tick) - start) / 1000 : 0;
  const cls = (side: "l" | "r", id: string) =>
    matched.includes(id) ? "done" : miss && miss[side] === id ? "miss" : sel?.side === side && sel.id === id ? "sel" : "";

  return (
    <div className="stack">
      <div className="between">
        <span className="mono">{secs.toFixed(1)} s</span>
        <span className="mono faint">
          {matched.length} / {pairs.length} · {mistakes} mistake{mistakes === 1 ? "" : "s"}
        </span>
      </div>
      {end ? (
        <div className="stack">
          <p className="display result-score">{secs.toFixed(1)} s</p>
          <p className="muted">
            {pairs.length} pairs, {mistakes} mistake{mistakes === 1 ? "" : "s"}. {mistakes === 0 ? "Clean round." : "Play again to beat it."}
          </p>
          <div>
            <button className="btn primary" onClick={onAgain}>
              <RotateCcw aria-hidden="true" />
              New round
            </button>
          </div>
        </div>
      ) : (
        <div className="match-grid">
          <div className="match-col" role="group" aria-label="Terms">
            {left.map((p) => (
              <button key={p.id} className={`match-tile term ${cls("l", p.id)}`} onClick={() => choose("l", p.id)} disabled={matched.includes(p.id)} aria-pressed={sel?.side === "l" && sel.id === p.id}>
                <Tex text={p.term} />
              </button>
            ))}
          </div>
          <div className="match-col" role="group" aria-label="Definitions">
            {right.map((p) => (
              <button key={p.id} className={`match-tile ${cls("r", p.id)}`} onClick={() => choose("r", p.id)} disabled={matched.includes(p.id)} aria-pressed={sel?.side === "r" && sel.id === p.id}>
                <Tex text={p.def} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
