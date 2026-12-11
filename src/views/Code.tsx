import { useLiveQuery } from "dexie-react-hooks";
import { FocusBar } from "../components/FocusBar";
import { award } from "../lib/game";
import { ArrowLeft, Check, CircleCheck, CircleX, Eye, Lightbulb, Play, RotateCcw, RotateCw, Send, Sparkles, Square, Trash2, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CodeEditor } from "../components/CodeEditor";
import { RepoAdder } from "../components/RepoAdder";
import { Note, Working, confirmAction, toast } from "../components/ui";
import { CODE_LEVELS, createLesson, ensureSampleLessons, lessonStatus, markStaleLessons, onLessonStatus, writeLesson } from "../lib/code/lessons";
import { TRACKS } from "../lib/code/tracks";
import { CODE_LANGS, RUNS_LOCALLY, codeLang, hasRepl, replCode, runCode, stopCode, type Line, type TestResult } from "../lib/code/run";
import { db, fmtCatalog, type CodeChatTurn, type CodeExercise, type CodeLesson } from "../lib/db";
import * as claude from "../lib/engine/claude";
import { useDocs } from "../lib/hooks";
import { Markdown } from "../lib/markdown";
import { go, href, useRoute } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";

let booted = false;

export default function Code() {
  const route = useRoute();
  useEffect(() => {
    if (booted) return;
    booted = true;
    void markStaleLessons().then(ensureSampleLessons);
  }, []);
  const id = route.parts[0];
  return id ? <Workspace id={id} exIndex={Number(route.parts[1] ?? 1) - 1} /> : <Hub />;
}

/* ------------------------------------------------------------------ */
/* Hub                                                                 */
/* ------------------------------------------------------------------ */

const PREFS = "folio.code.v1";

function Hub() {
  const settings = useSettings();
  const on = claudeOn(settings);
  const lessons = useLiveQuery(() => db.lessons.orderBy("createdAt").reverse().toArray(), []) ?? [];
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");
  const saved = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(PREFS) ?? "{}") as { lang?: string; level?: string; track?: string };
    } catch {
      return {};
    }
  }, []);
  const [lang, setLang] = useState(saved.lang ?? "python");
  const [level, setLevel] = useState(saved.level ?? "Beginner");
  const [topic, setTopic] = useState("");
  const [material, setMaterial] = useState("");
  const [docId, setDocId] = useState("");
  const [busy, setBusy] = useState(false);
  const [track, setTrack] = useState(saved.track ?? "");
  const [repoOpen, setRepoOpen] = useState(false);
  useEffect(() => localStorage.setItem(PREFS, JSON.stringify({ lang, level, track })), [lang, level, track]);
  const L = codeLang(lang);
  const custom = !CODE_LANGS.some((l) => l.id === lang);
  const T = TRACKS.find((t) => t.id === track);
  const pickTrack = (id: string) => {
    if (id === track) return setTrack("");
    setTrack(id);
    const t = TRACKS.find((x) => x.id === id);
    if (t) setLang(t.lang);
  };

  const make = async () => {
    if (!topic.trim()) return toast("Name a topic first, e.g. “linked lists” or “async/await”.");
    if (!lang.trim()) return toast("Name the language first.");
    setBusy(true);
    try {
      const id = await createLesson({ lang, level, topic: topic.trim(), material, docId: docId || undefined });
      go("code", id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start.", { kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack loose">
      <header className="view-head">
        <div className="stack tight">
          <h1 className="title">Code</h1>
          <p className="muted measure">Learn anything you can code: AI, databases, algorithms, security, any language. Pick a track or type your own topic. Folio writes the theory and four exercises, then gives you an editor and a terminal beside them.</p>
        </div>
      </header>

      <section className="code-new" aria-labelledby="cn-h">
        <h2 id="cn-h" className="caps rule-head">
          New lesson
        </h2>
        <div className="code-form">
          <div className="field code-wide">
            <span className="caps faint">Track (optional)</span>
            <div className="code-tracks" role="group" aria-label="Track">
              {TRACKS.map((t) => (
                <button key={t.id} className="code-track" aria-pressed={track === t.id} onClick={() => pickTrack(t.id)}>
                  {t.name}
                </button>
              ))}
            </div>
          </div>
          <label className="field">
            <span className="caps faint">Language</span>
            <select className="select" value={custom ? "__other" : lang} onChange={(e) => setLang(e.target.value === "__other" ? "" : e.target.value)}>
              {CODE_LANGS.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
              <option value="__other">Another language…</option>
            </select>
            {custom && <input className="input" value={lang} onChange={(e) => setLang(e.target.value)} placeholder="e.g. Zig, COBOL, Prolog, Verilog" aria-label="Language name" autoFocus />}
          </label>
          <div className="field">
            <span className="caps faint">Level</span>
            <div className="seg" role="group" aria-label="Level">
              {CODE_LEVELS.map((l) => (
                <button key={l} aria-pressed={level === l} onClick={() => setLevel(l)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
          <label className="field code-wide">
            <span className="caps faint">Topic</span>
            <input
              className="input"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && on && make()}
              placeholder="e.g. recursion, neural networks, JOINs, hashing passwords, ownership and borrowing"
            />
            {T && (
              <span className="code-starters">
                {T.topics.map((x) => (
                  <button key={x} type="button" className="code-starter" aria-pressed={topic === x} onClick={() => setTopic(x)}>
                    {x}
                  </button>
                ))}
              </span>
            )}
          </label>
          <label className="field code-wide">
            <span className="caps faint">Your material (optional)</span>
            <textarea className="textarea" value={material} onChange={(e) => setMaterial(e.target.value)} placeholder="Paste lecture notes, a textbook section or an assignment. The lesson follows it." style={{ minHeight: 110 }} />
          </label>
          {docs.length > 0 && (
            <label className="field code-wide">
              <span className="caps faint">Or use a document from your library</span>
              <select className="select" value={docId} onChange={(e) => setDocId(e.target.value)} style={{ maxWidth: 480 }}>
                <option value="">None</option>
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {fmtCatalog(d.catalog)} · {d.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <details className="field code-wide code-repo" open={repoOpen} onToggle={(e) => setRepoOpen((e.target as HTMLDetailsElement).open)}>
            <summary className="caps faint">Or learn from a GitHub repo</summary>
            <RepoAdder
              submitLabel="Use"
              onAdded={async (id) => {
                const d = await db.docs.get(id);
                setDocId(id);
                if (!topic.trim() && d) setTopic(`how ${d.title} works`);
                setRepoOpen(false);
                toast(`Added “${d?.title ?? "the repo"}” to your library. The lesson will follow its code.`);
              }}
            />
          </details>
        </div>
        <p className="faint small">{RUNS_LOCALLY[L.check]}</p>
        {!on && (
          <Note>
            Writing lessons needs Claude. Add your API key in <a href={href("settings")}>Settings</a>. The three sample lessons below work without one.
          </Note>
        )}
        <div>
          <button className="btn primary" onClick={make} disabled={!on || busy}>
            <Sparkles aria-hidden="true" />
            Write the lesson
          </button>
        </div>
      </section>

      <section className="stack tight" aria-labelledby="cl-h">
        <h2 id="cl-h" className="caps rule-head">
          Your lessons <span className="aside mono">{lessons.length}</span>
        </h2>
        {lessons.length === 0 ? (
          <p className="faint">Nothing here yet.</p>
        ) : (
          <ol className="rows">
            {lessons.map((l) => (
              <LessonRow key={l.id} l={l} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function LessonRow({ l }: { l: CodeLesson }) {
  const status = useSyncExternalStore(onLessonStatus, () => lessonStatus(l.id));
  const done = l.exercises.filter((e) => l.work[e.id]?.passed).length;
  return (
    <li className="lang-row">
      <a className="lang-row-main code-row" href={href("code", l.id)}>
        <span className="mono faint">{codeLang(l.lang).name}</span>
        <span className="lang-row-title">{l.title}</span>
        <span className="faint small">
          {l.level}
          {l.sample ? " · sample" : ""}
        </span>
        <span className="mono faint small">
          {l.status === "writing" ? status ?? "Writing…" : l.status === "error" ? "Stopped" : `${done} of ${l.exercises.length} solved`}
        </span>
      </a>
      <button
        className="icon-btn"
        aria-label={`Delete ${l.title}`}
        onClick={async () => {
          if (await confirmAction("Delete this lesson?", `“${l.title}”, your code and the tutor chat will be removed.`)) await db.lessons.delete(l.id);
        }}
      >
        <Trash2 aria-hidden="true" />
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Workspace                                                           */
/* ------------------------------------------------------------------ */

function Workspace({ id, exIndex }: { id: string; exIndex: number }) {
  const lesson = useLiveQuery(() => db.lessons.get(id).then((l) => l ?? null), [id]);
  const status = useSyncExternalStore(onLessonStatus, () => lessonStatus(id));

  useEffect(() => {
    if (lesson) document.title = `${lesson.title} · Code · Folio`;
  }, [lesson?.title]);

  if (lesson === undefined) return <Working label="Opening" />;
  if (lesson === null)
    return (
      <div className="stack">
        <p>This lesson is gone.</p>
        <a className="btn" href={href("code")}>
          Back to Code
        </a>
      </div>
    );
  if (lesson.status === "writing") return <Working label={`Writing your ${codeLang(lesson.lang).name} lesson on ${lesson.topic}`} status={status} />;
  if (lesson.status === "error" || !lesson.exercises.length)
    return (
      <div className="stack" style={{ maxWidth: 560 }}>
        <a className="btn ghost small" href={href("code")} style={{ justifySelf: "start" }}>
          <ArrowLeft aria-hidden="true" />
          Code
        </a>
        <Note kind="warn">{lesson.error ?? "This lesson has no exercises."}</Note>
        <button className="btn" style={{ justifySelf: "start" }} onClick={() => (claudeOn() ? void writeLesson(id) : toast("Add your Claude API key in Settings."))}>
          <RotateCw aria-hidden="true" />
          Try again
        </button>
      </div>
    );
  const i = Math.min(Math.max(0, exIndex), lesson.exercises.length - 1);
  return <Bench key={lesson.exercises[i].id} lesson={lesson} index={i} />;
}

type Pane = "exercise" | "tutor";

function Bench({ lesson, index }: { lesson: CodeLesson; index: number }) {
  const ex = lesson.exercises[index];
  const lang = codeLang(lesson.lang);
  const saved = lesson.work[ex.id];
  const [code, setCode] = useState(saved?.code ?? ex.starter);
  const [lines, setLines] = useState<Line[]>([]);
  const [tests, setTests] = useState<TestResult[] | null>(null);
  const [running, setRunning] = useState(false);
  const [stdin, setStdin] = useState("");
  const [showStdin, setShowStdin] = useState(false);
  const [hints, setHints] = useState(saved?.hintsShown ?? 0);
  const [solution, setSolution] = useState(false);
  const [pane, setPane] = useState<Pane>("exercise");
  const [cmd, setCmd] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [hIdx, setHIdx] = useState(-1);
  const termRef = useRef<HTMLDivElement>(null);
  const abort = useRef<AbortController | null>(null);
  const passed = !!saved?.passed;

  // Save code as you type.
  useEffect(() => {
    const t = window.setTimeout(() => {
      void db.lessons.get(lesson.id).then((l) => {
        if (!l) return;
        const prev = l.work[ex.id];
        if (prev?.code === code) return;
        return db.lessons.update(lesson.id, { work: { ...l.work, [ex.id]: { passed: prev?.passed ?? false, hintsShown: prev?.hintsShown, code } } });
      });
    }, 500);
    return () => window.clearTimeout(t);
  }, [code]);

  useEffect(() => {
    termRef.current?.scrollTo({ top: termRef.current.scrollHeight });
  }, [lines]);

  useEffect(() => () => stopCode(lang), []);

  const out = (l: Line) => setLines((ls) => [...ls.slice(-400), l]);

  const exec = async (check: boolean) => {
    if (running) return;
    if (lang.check === "ai" && !claudeOn()) return toast(`Running ${lang.name} needs Claude: add your API key in Settings. Python, JavaScript, TypeScript and SQL run offline.`);
    setRunning(true);
    setTests(null);
    setLines((ls) => [...ls.slice(-200), { kind: "cmd", text: check ? `check ${fileName(lang.id)}` : `run ${fileName(lang.id)}` }]);
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const r = await runCode(lang, code, { tests: check ? ex.tests : [], stdin, setup: ex.setup, solution: check ? ex.solution : undefined }, out, ctrl.signal);
      if (check) {
        const results = r.tests;
        setTests(results);
        if (!r.ok && !results.length) out({ kind: "fail", text: "Fix the error above, then check again." });
        results.forEach((t) => out({ kind: t.passed ? "ok" : "fail", text: `${t.passed ? "✓" : "✗"} ${t.name}${!t.passed && t.note ? ` · ${t.note}` : ""}` }));
        const all = r.ok && results.length > 0 && results.every((t) => t.passed);
        if (results.length) out({ kind: all ? "ok" : "info", text: all ? (results.length === 1 ? "Check passed." : `All ${results.length} checks passed.`) : `${results.filter((t) => t.passed).length} of ${results.length} checks passed.` });
        if (all) {
          const l = await db.lessons.get(lesson.id);
          if (l && !l.work[ex.id]?.passed) award(15, "code");
          if (l) await db.lessons.update(lesson.id, { work: { ...l.work, [ex.id]: { ...l.work[ex.id], code, passed: true } } });
        }
      }
    } catch (e) {
      out({ kind: "err", text: claude.toAIError(e).message });
    } finally {
      setRunning(false);
      abort.current = null;
    }
  };

  const stop = () => {
    abort.current?.abort();
    stopCode(lang);
    setRunning(false);
    out({ kind: "info", text: "Stopped." });
  };

  const submitCmd = async () => {
    const c = cmd.trim();
    if (!c) return;
    setHistory((h) => [c, ...h.slice(0, 49)]);
    setHIdx(-1);
    setCmd("");
    if (c === "clear") return setLines([]);
    out({ kind: "cmd", text: c });
    setRunning(true);
    try {
      await replCode(lang, c, out);
    } finally {
      setRunning(false);
    }
  };

  const reveal = async () => {
    if (!solution && !(await confirmAction("Show the solution?", "Try a hint first. You can still check your own code afterwards.", "Show it"))) return;
    setSolution((s) => !s);
  };

  const prompt = lang.check === "py" ? ">>>" : lang.check === "sql" ? "sql>" : ">";
  const n = lesson.exercises.length;

  return (
    <div className="code-bench">
      <header className="code-head">
        <a className="icon-btn" href={href("code")} aria-label="Back to Code">
          <ArrowLeft aria-hidden="true" />
        </a>
        <div className="stack tight grow">
          <p className="mono faint small">
            {lang.name.toUpperCase()} · {lesson.level.toUpperCase()}
          </p>
          <h1 className="code-title">{lesson.title}</h1>
        </div>
        <nav className="seg code-steps" aria-label="Exercises">
          {lesson.exercises.map((e, k) => (
            <a key={e.id} href={href("code", lesson.id, k + 1)} aria-current={k === index ? "page" : undefined} title={e.title}>
              {lesson.work[e.id]?.passed ? <Check aria-label="solved" /> : null}
              {k + 1}
              <span className="step-name">{e.title}</span>
            </a>
          ))}
        </nav>
      </header>

      <div className="code-split">
        <section className="code-left" aria-label="Question and theory">
          <div className="seg code-pane-tabs" role="tablist">
            <button role="tab" aria-selected={pane === "exercise"} aria-pressed={pane === "exercise"} onClick={() => setPane("exercise")}>
              Question & theory
            </button>
            <button role="tab" aria-selected={pane === "tutor"} aria-pressed={pane === "tutor"} onClick={() => setPane("tutor")}>
              Ask the tutor
            </button>
          </div>
          {pane === "exercise" ? (
            <div className="code-left-scroll">
              <article className="code-q">
                <p className="mono faint small">
                  EXERCISE {index + 1} OF {n} · {ex.difficulty.toUpperCase()}
                  {passed && <span className="solved"> · SOLVED</span>}
                </p>
                <h2 className="code-q-title">{ex.title}</h2>
                <Markdown text={ex.prompt} />
                {ex.setup && (
                  <details className="code-setup">
                    <summary className="caps faint">Tables in this exercise</summary>
                    <pre>
                      <code>{ex.setup}</code>
                    </pre>
                  </details>
                )}
                {ex.tests.length > 0 && (
                  <details className="code-setup">
                    <summary className="caps faint">What Check tests ({ex.tests.length})</summary>
                    <ul className="code-test-list">
                      {ex.tests.map((t, k) => {
                        const r = tests?.find((x) => x.name === t.name);
                        return (
                          <li key={k} className={r ? (r.passed ? "pass" : "fail") : ""}>
                            {r ? r.passed ? <CircleCheck aria-label="passed" /> : <CircleX aria-label="failed" /> : <span className="dot" aria-hidden="true" />}
                            {t.name}
                          </li>
                        );
                      })}
                    </ul>
                  </details>
                )}
                <div className="cluster code-q-actions">
                  <button className="btn small" onClick={() => setHints((h) => Math.min(ex.hints.length, h + 1))} disabled={hints >= ex.hints.length}>
                    <Lightbulb aria-hidden="true" />
                    {hints === 0 ? "Hint" : hints >= ex.hints.length ? "No more hints" : "Another hint"}
                  </button>
                  <button className="btn small ghost" onClick={reveal}>
                    <Eye aria-hidden="true" />
                    {solution ? "Hide solution" : "Solution"}
                  </button>
                  {index + 1 < n && (
                    <a className={`btn small ${passed ? "primary" : "ghost"}`} href={href("code", lesson.id, index + 2)}>
                      Next exercise
                    </a>
                  )}
                </div>
                {hints > 0 && (
                  <ol className="code-hints">
                    {ex.hints.slice(0, hints).map((h, k) => (
                      <li key={k}>
                        <Markdown text={h} />
                      </li>
                    ))}
                  </ol>
                )}
                {solution && (
                  <div className="code-solution">
                    <Markdown text={"```" + lang.id + "\n" + ex.solution + "\n```"} />
                    <button className="btn small" onClick={() => setCode(ex.solution)}>
                      Put it in the editor
                    </button>
                  </div>
                )}
              </article>
              <ClusterTheory lesson={lesson} />
            </div>
          ) : (
            <Tutor lesson={lesson} ex={ex} code={code} output={lines.map((l) => l.text).join("\n")} />
          )}
        </section>

        <section className="code-right" aria-label="Editor and terminal">
          <div className="code-toolbar">
            <span className="mono small faint">{fileName(lang.id)}</span>
            <span className="grow" />
            <button className="btn small ghost" onClick={() => setCode(ex.starter)} title="Back to the starter code">
              <RotateCcw aria-hidden="true" />
              Reset
            </button>
            {running ? (
              <button className="btn small" onClick={stop}>
                <Square aria-hidden="true" />
                Stop
              </button>
            ) : (
              <button className="btn small" onClick={() => exec(false)} title="Run (Ctrl+Enter)">
                <Play aria-hidden="true" />
                Run
              </button>
            )}
            <button className="btn small primary" onClick={() => exec(true)} disabled={running}>
              <Check aria-hidden="true" />
              Check
            </button>
          </div>
          <CodeEditor lang={lang} value={code} onChange={setCode} onRun={() => exec(false)} label={`${lang.name} editor`} />
          <div className="code-term">
            <div className="code-term-bar">
              <span className="caps small">Terminal</span>
              {tests && tests.length > 0 && (
                <span className={`mono small ${tests.every((t) => t.passed) ? "ok" : "bad"}`}>
                  {tests.filter((t) => t.passed).length}/{tests.length} checks
                </span>
              )}
              <span className="grow" />
              {(lang.check === "py" || lang.check === "ai") && (
                <button className="btn tiny ghost" onClick={() => setShowStdin((s) => !s)} aria-pressed={showStdin}>
                  Input
                </button>
              )}
              <button className="btn tiny ghost" onClick={() => setLines([])}>
                Clear
              </button>
            </div>
            {showStdin && (
              <textarea className="code-stdin mono" value={stdin} onChange={(e) => setStdin(e.target.value)} placeholder="Text your program reads with input(), one line per call" aria-label="Program input" />
            )}
            <div className="code-term-out mono" ref={termRef} role="log" aria-live="polite" onClick={() => document.getElementById("code-cmd")?.focus()}>
              {lines.length === 0 && <p className="faint">Press Run (Ctrl+Enter) to run your code, or Check to test it. {hasRepl(lang) ? "Type below to try lines on their own." : ""}</p>}
              {lines.map((l, k) => (
                <pre key={k} className={`tl ${l.kind}`}>
                  {l.kind === "cmd" ? `$ ${l.text}` : l.text}
                </pre>
              ))}
              {running && <pre className="tl info blink">…</pre>}
            </div>
            {hasRepl(lang) && (
              <label className="code-term-in mono">
                <span aria-hidden="true">{prompt}</span>
                <input
                  id="code-cmd"
                  value={cmd}
                  onChange={(e) => setCmd(e.target.value)}
                  disabled={running}
                  aria-label="Terminal command"
                  spellCheck={false}
                  autoComplete="off"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void submitCmd();
                    if (e.key === "ArrowUp" && history.length) {
                      const k = Math.min(history.length - 1, hIdx + 1);
                      setHIdx(k);
                      setCmd(history[k]);
                      e.preventDefault();
                    }
                    if (e.key === "ArrowDown") {
                      const k = hIdx - 1;
                      setHIdx(k);
                      setCmd(k >= 0 ? history[k] : "");
                      e.preventDefault();
                    }
                  }}
                  placeholder={lang.check === "sql" ? "SELECT * FROM …" : "Try an expression"}
                />
              </label>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}

const EXT: Record<string, string> = { python: "py", javascript: "js", typescript: "ts", sql: "sql", java: "java", c: "c", cpp: "cpp", csharp: "cs", go: "go", rust: "rs", kotlin: "kt", swift: "swift", php: "php", ruby: "rb", bash: "sh", r: "R" };
const fileName = (id: string) => (id === "java" ? "Main.java" : `main.${EXT[id] ?? "txt"}`);

/* ------------------------------------------------------------------ */
/* Tutor                                                               */
/* ------------------------------------------------------------------ */

const QUICK = ["Explain this exercise in simpler words", "Give me a small hint", "Review my code", "Why is my code failing?", "Explain the theory with another example"];

function Tutor({ lesson, ex, code, output }: { lesson: CodeLesson; ex: CodeExercise; code: string; output: string }) {
  const settings = useSettings();
  const on = claudeOn(settings);
  const [input, setInput] = useState("");
  const [live, setLive] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const chat = lesson.chat;

  useEffect(() => endRef.current?.scrollIntoView({ block: "end" }), [chat.length, live]);

  const send = async (text: string) => {
    const q = text.trim();
    if (!q || live !== null) return;
    if (!on) return toast("The tutor needs Claude. Add your API key in Settings.");
    setInput("");
    const turns: CodeChatTurn[] = [...chat, { role: "user", text: q }];
    await db.lessons.update(lesson.id, { chat: turns });
    setLive("");
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const answer = await claude.codeChat(
        { langName: codeLang(lesson.lang).name, theory: lesson.theory, exercise: ex, code, output },
        turns.slice(-16),
        { signal: ctrl.signal, onText: (t) => setLive(t) },
      );
      await db.lessons.update(lesson.id, { chat: [...turns, { role: "assistant", text: answer }] });
    } catch (e) {
      const err = claude.toAIError(e);
      if (err.kind !== "aborted") toast(err.message, { kind: "error" });
    } finally {
      setLive(null);
      abort.current = null;
    }
  };

  return (
    <div className="code-tutor">
      <div className="code-tutor-log">
        {chat.length === 0 && live === null && (
          <div className="stack tight">
            <p className="muted">Ask about the theory, this exercise or your code. The tutor sees your editor and the terminal output.</p>
            {!on && <Note>The tutor needs Claude. Add your API key in <a href={href("settings")}>Settings</a>.</Note>}
          </div>
        )}
        {chat.map((t, k) => (
          <div key={k} className={`code-msg ${t.role}`}>
            {t.role === "user" ? <p>{t.text}</p> : <Markdown text={t.text} />}
          </div>
        ))}
        {live !== null && <div className="code-msg assistant">{live ? <Markdown text={live} /> : <Working label="Thinking" />}</div>}
        <div ref={endRef} />
      </div>
      <div className="cluster code-quick">
        {QUICK.map((q) => (
          <button key={q} className="btn tiny ghost" onClick={() => send(q)} disabled={!on || live !== null}>
            {q}
          </button>
        ))}
        {chat.length > 0 && (
          <button className="btn tiny ghost" onClick={() => db.lessons.update(lesson.id, { chat: [] })} disabled={live !== null}>
            <X aria-hidden="true" />
            Clear chat
          </button>
        )}
      </div>
      <form
        className="code-ask"
        onSubmit={(e) => {
          e.preventDefault();
          void send(input);
        }}
      >
        <textarea
          className="textarea"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
          placeholder="Ask anything about this topic"
          aria-label="Ask the tutor"
          disabled={!on}
        />
        {live !== null ? (
          <button type="button" className="btn" onClick={() => abort.current?.abort()}>
            <Square aria-hidden="true" />
            Stop
          </button>
        ) : (
          <button type="submit" className="btn primary" disabled={!on || !input.trim()}>
            <Send aria-hidden="true" />
            Ask
          </button>
        )}
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Theory as a roadmap of clusters                                     */
/* ------------------------------------------------------------------ */

const NL = String.fromCharCode(10);

/** Splits theory Markdown at its "## " headings, ignoring headings inside code blocks. */
export function splitClusters(md: string): { intro: string; clusters: { title: string; body: string }[] } {
  const lines = md.split(NL);
  let fence = false;
  let intro: string[] = [];
  const clusters: { title: string; body: string[] }[] = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const m = !fence && line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (m) clusters.push({ title: m[1].replace(/^(cluster\s*)?\d+\s*[.:·)\-]\s*/i, ""), body: [] });
    else if (clusters.length) clusters[clusters.length - 1].body.push(line);
    else intro.push(line);
  }
  if (!clusters.length) return { intro: "", clusters: [{ title: "Theory", body: intro.join(NL) }] };
  return { intro: intro.join(NL).trim(), clusters: clusters.map((c) => ({ title: c.title, body: c.body.join(NL).trim() })) };
}

function ClusterTheory({ lesson }: { lesson: CodeLesson }) {
  const { intro, clusters } = useMemo(() => splitClusters(lesson.theory), [lesson.theory]);
  const done = lesson.theoryDone ?? [];
  const firstOpen = clusters.findIndex((_, i) => !done.includes(i));
  const [open, setOpen] = useState<number | null>(firstOpen >= 0 ? firstOpen : null);
  const n = clusters.length;
  const finished = clusters.filter((_, i) => done.includes(i)).length;

  const mark = async (i: number, on: boolean) => {
    const cur = await db.lessons.get(lesson.id);
    if (!cur) return;
    const set = new Set(cur.theoryDone ?? []);
    if (on) set.add(i);
    else set.delete(i);
    await db.lessons.update(lesson.id, { theoryDone: [...set].sort((a, b) => a - b) });
    if (on) {
      const next = clusters.findIndex((_, k) => k > i && !set.has(k));
      setOpen(next >= 0 ? next : null);
      if (next >= 0) setTimeout(() => document.getElementById(`tc-${lesson.id}-${next}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    }
  };

  return (
    <article className="code-theory">
      <FocusBar className="compact" />
      <div className="between">
        <h2 className="caps">Theory roadmap</h2>
        <span className="mono faint small">
          {finished} / {n} clusters
        </span>
      </div>
      <div className="tc-meter" aria-hidden="true">
        {clusters.map((_, i) => (
          <i key={i} className={done.includes(i) ? "done" : i === open ? "open" : ""} />
        ))}
      </div>
      {intro && (
        <div className="tc-intro">
          <Markdown text={intro} />
        </div>
      )}
      <ol className="tc-list">
        {clusters.map((c, i) => {
          const isDone = done.includes(i);
          const isOpen = open === i;
          return (
            <li key={i} id={`tc-${lesson.id}-${i}`} className={`tc ${isDone ? "done" : ""} ${isOpen ? "open" : ""}`}>
              <button className="tc-head" onClick={() => setOpen(isOpen ? null : i)} aria-expanded={isOpen}>
                <span className="tc-num mono">{isDone ? <Check aria-label="done" /> : String(i + 1).padStart(2, "0")}</span>
                <span className="grow">{c.title}</span>
              </button>
              {isOpen && (
                <div className="tc-body">
                  <Markdown text={c.body} />
                  <div className="cluster" style={{ gap: 8 }}>
                    {isDone ? (
                      <button className="btn small ghost" onClick={() => mark(i, false)}>
                        Mark not done
                      </button>
                    ) : (
                      <button className="btn small primary" onClick={() => mark(i, true)}>
                        <Check aria-hidden="true" />
                        {i + 1 < n ? "Got it: next cluster" : "Got it: on to the exercises"}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </article>
  );
}

