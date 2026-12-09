import { Check, CircleAlert, Loader2, RotateCcw, Send, Square, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { Note, confirmAction, errorText, toast } from "../components/ui";
import { AnalysisChart } from "../components/AnalysisChart";
import { clearBuddy, loadBuddy, runBuddy, saveBuddy, undoCards, type BuddyItem } from "../lib/engine/buddy";
import { Markdown } from "../lib/markdown";
import { href } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";

const STARTERS = [
  "Design a test on my material, then analyse my strengths and weaknesses",
  "What should I study right now?",
  "Quiz me on my weakest topic, 5 questions",
  "Make cards from the pages I keep forgetting",
  "Explain the hardest idea in my latest document",
];

export default function Buddy() {
  const on = claudeOn(useSettings());
  const [items, setItems] = useState<BuddyItem[]>([]);
  const history = useRef<BetaMessageParam[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | undefined>();
  const abort = useRef<AbortController | null>(null);
  const answers = useRef(new Map<string, (a: string) => void>());
  const tests = useRef(new Map<string, (a: string[]) => void>());
  const log = useRef<HTMLDivElement>(null);
  const [undone, setUndone] = useState<Set<string>>(new Set());

  useEffect(() => {
    void loadBuddy().then((t) => {
      history.current = t.messages;
      setItems(t.items);
      setLoaded(true);
    });
    return () => abort.current?.abort();
  }, []);

  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, status]);

  const send = async (text: string) => {
    const t = text.trim();
    if (!t || busy) return;
    setInput("");
    setBusy(true);
    abort.current = new AbortController();
    const before = items;
    try {
      const out = await runBuddy(history.current, items, t, {
        onItems: setItems,
        onStatus: setStatus,
        awaitAnswer: (id) => new Promise<string>((resolve) => answers.current.set(id, resolve)),
        awaitTest: (id) => new Promise<string[]>((resolve) => tests.current.set(id, resolve)),
        signal: abort.current.signal,
      });
      history.current = out.messages;
      await saveBuddy(out.messages, out.items);
    } catch (e) {
      // A stopped or failed turn is dropped, so the saved conversation stays valid.
      setItems(before);
      if (!abort.current.signal.aborted) toast(errorText(e), { kind: "error" });
      setInput(t);
    } finally {
      answers.current.clear();
      tests.current.clear();
      setBusy(false);
      setStatus(undefined);
    }
  };

  const answer = (id: string, a: string) => {
    const r = answers.current.get(id);
    if (!r) return;
    answers.current.delete(id);
    r(a);
  };

  const submitTest = (id: string, a: string[]) => {
    const r = tests.current.get(id);
    if (!r) return;
    tests.current.delete(id);
    r(a);
  };

  const reset = async () => {
    if (items.length && !(await confirmAction("Start a new chat?", "Your buddy forgets this conversation. Cards and reviews it made stay.", "New chat"))) return;
    abort.current?.abort();
    await clearBuddy();
    history.current = [];
    setItems([]);
  };

  return (
    <div className="ask-view buddy-view">
      <div className="view-head">
        <div>
          <h1 className="title">Study buddy</h1>
          <p>A tutor that works inside Folio: it checks your progress, reads your pages, quizzes you, makes cards and lines up reviews.</p>
        </div>
        {items.length > 0 && (
          <button className="btn small ghost" onClick={reset} disabled={busy}>
            <RotateCcw aria-hidden="true" />
            New chat
          </button>
        )}
      </div>

      {!on ? (
        <Note>
          The study buddy needs Claude. Add your API key in <a href={href("settings")}>Settings</a>.
        </Note>
      ) : (
        <div className="chat">
          <div className="chat-log" ref={log} aria-live="polite">
            {loaded && !items.length && (
              <div className="chat-empty stack">
                <p className="muted">Pick one to start, or type your own.</p>
                <ul className="suggest">
                  {STARTERS.map((s) => (
                    <li key={s}>
                      <button className="row-btn" onClick={() => send(s)}>
                        {s}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {items.map((it, i) => (
              <Item key={i} it={it} busy={busy} onAnswer={answer} onSubmitTest={submitTest} onSend={send} undone={undone} onUndo={async (ids, key) => {
                await undoCards(ids);
                setUndone((s) => new Set(s).add(key));
                toast(`Removed ${ids.length} card${ids.length === 1 ? "" : "s"}.`);
              }} />
            ))}
            {status && (
              <p className="buddy-status mono small faint" role="status">
                <Loader2 aria-hidden="true" className="spin" />
                {status}
              </p>
            )}
          </div>

          <form
            className="chat-input"
            onSubmit={(e) => {
              e.preventDefault();
              void send(input);
            }}
          >
            <label className="sr-only" htmlFor="buddy-in">
              Message your study buddy
            </label>
            <textarea
              id="buddy-in"
              className="textarea"
              rows={2}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send(input);
                }
              }}
              placeholder="e.g. Quiz me on chapter 3, then make cards for what I miss"
            />
            <div className="chat-actions">
              <span className="mono faint">Enter to send · it can change your cards; every change can be undone</span>
              {busy ? (
                <button type="button" className="btn small" onClick={() => abort.current?.abort()}>
                  <Square aria-hidden="true" />
                  Stop
                </button>
              ) : (
                <button type="submit" className="btn small primary" disabled={!input.trim()}>
                  <Send aria-hidden="true" />
                  Send
                </button>
              )}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function Item({
  it,
  busy,
  onAnswer,
  onSubmitTest,
  onSend,
  undone,
  onUndo,
}: {
  it: BuddyItem;
  busy: boolean;
  onAnswer: (id: string, a: string) => void;
  onSubmitTest: (id: string, a: string[]) => void;
  onSend: (text: string) => void;
  undone: Set<string>;
  onUndo: (ids: string[], key: string) => void;
}) {
  if (it.kind === "user")
    return (
      <div className="msg user">
        <div className="msg-user">{it.text}</div>
      </div>
    );
  if (it.kind === "text")
    return (
      <div className="msg">
        <Markdown text={it.text} />
      </div>
    );
  if (it.kind === "tool")
    return (
      <div className={`buddy-tool ${it.state}`}>
        {it.state === "running" ? <Loader2 aria-hidden="true" className="spin" /> : it.state === "done" ? <Check aria-hidden="true" /> : <CircleAlert aria-hidden="true" />}
        <span className="buddy-tool-label">{it.label}</span>
        {it.summary && <span className="mono small faint">· {it.summary}</span>}
        {it.action &&
          ("href" in it.action ? (
            <a className="btn small primary buddy-tool-act" href={it.action.href}>
              {it.action.label}
            </a>
          ) : undone.has(it.id) ? (
            <span className="mono small faint buddy-tool-act">Undone</span>
          ) : (
            <button className="btn small ghost buddy-tool-act" onClick={() => onUndo((it.action as { undoCards: string[] }).undoCards, it.id)}>
              <Undo2 aria-hidden="true" />
              {it.action.label}
            </button>
          ))}
      </div>
    );
  if (it.kind === "test") return <TestCard it={it} busy={busy} onSubmit={onSubmitTest} />;
  if (it.kind === "analysis") {
    const weak = it.topics.filter((t) => t.band !== "strong").map((t) => t.topic);
    return (
      <section className="buddy-analysis" aria-label={`Results of ${it.title}`}>
        <AnalysisChart title={it.title} topics={it.topics} />
        {it.summary && <p className="small">{it.summary}</p>}
        {weak.length > 0 && (
          <div className="cluster" style={{ gap: 8 }}>
            <button className="btn small primary" disabled={busy} onClick={() => onSend(`Teach me my weak topics one at a time: ${weak.join(", ")}.`)}>
              Teach me the weak topics
            </button>
            <button className="btn small" disabled={busy} onClick={() => onSend(`Make a focus file (FOL) for my weak topics: ${weak.join(", ")}.`)}>
              Make a FOL file for them
            </button>
          </div>
        )}
      </section>
    );
  }
  return <QuizCard it={it} busy={busy} onAnswer={onAnswer} />;
}

function TestCard({ it, busy, onSubmit }: { it: Extract<BuddyItem, { kind: "test" }>; busy: boolean; onSubmit: (id: string, a: string[]) => void }) {
  const qs = it.test.questions;
  const [a, setA] = useState<string[]>(() => it.answers ?? qs.map(() => ""));
  const done = it.answers !== undefined;
  const live = !done && busy;
  const answered = a.filter((x) => x.trim()).length;
  const set = (i: number, v: string) => setA((cur) => cur.map((x, j) => (j === i ? v : x)));
  const right = done ? qs.filter((q, i) => q.kind === "mcq" && a[i] === q.answer).length : 0;
  const mcqs = qs.filter((q) => q.kind === "mcq").length;
  return (
    <section className="buddy-test" aria-label={it.test.title}>
      <header className="between">
        <div>
          <div className="caps faint small">Test · {qs.length} questions</div>
          <h2 className="buddy-test-title">{it.test.title}</h2>
        </div>
        {done && mcqs > 0 && (
          <span className="mono small">
            {right}/{mcqs} multiple choice right
          </span>
        )}
      </header>
      <ol className="buddy-test-qs">
        {qs.map((q, i) => {
          const ok = done && q.kind === "mcq" ? a[i] === q.answer : undefined;
          return (
            <li key={i} className={ok === true ? "right" : ok === false ? "wrong" : ""}>
              <div className="cluster" style={{ gap: 8 }}>
                <span className="mono small faint">Q{i + 1}</span>
                <span className="chip">{q.topic}</span>
                {q.page && <span className="mono small faint">p. {q.page}</span>}
              </div>
              <Markdown text={q.question} />
              {q.kind === "mcq" && q.options ? (
                <div className="buddy-options" role="radiogroup" aria-label={`Question ${i + 1}`}>
                  {q.options.map((o) => (
                    <button
                      key={o}
                      type="button"
                      role="radio"
                      aria-checked={a[i] === o}
                      className={`buddy-option ${a[i] === o ? "chosen picked" : ""} ${done && o === q.answer ? "answer" : ""}`}
                      disabled={!live}
                      onClick={() => set(i, o)}
                    >
                      {done && o === q.answer ? <Check aria-hidden="true" /> : done && a[i] === o ? <X aria-hidden="true" /> : null}
                      <Markdown text={o} />
                    </button>
                  ))}
                </div>
              ) : (
                <textarea className="textarea" rows={2} value={a[i]} onChange={(e) => set(i, e.target.value)} disabled={!live} placeholder="Your answer" aria-label={`Answer to question ${i + 1}`} />
              )}
              {done && (
                <div className="buddy-explain small muted">
                  {q.kind === "short" && <p>Model answer: {q.answer}</p>}
                  <Markdown text={q.explanation} />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {!done && (
        <div className="cluster" style={{ gap: 10 }}>
          <button className="btn primary" disabled={!live || answered === 0} onClick={() => onSubmit(it.id, a.map((x) => x.trim()))}>
            Submit test
          </button>
          <span className="mono small faint">
            {answered} of {qs.length} answered{answered < qs.length ? " · blanks count as skipped" : ""}
          </span>
        </div>
      )}
    </section>
  );
}

function QuizCard({ it, busy, onAnswer }: { it: Extract<BuddyItem, { kind: "quiz" }>; busy: boolean; onAnswer: (id: string, a: string) => void }) {
  const [text, setText] = useState("");
  const answered = it.given !== undefined;
  const live = !answered && busy;
  return (
    <section className={`buddy-quiz ${answered ? (it.correct === false ? "wrong" : it.correct ? "right" : "done") : ""}`} aria-label="Quiz question">
      <div className="caps faint small">Question{it.ask.page ? ` · p. ${it.ask.page}` : ""}</div>
      <Markdown text={it.ask.question} />
      {it.ask.kind === "mcq" && it.ask.options ? (
        <div className="buddy-options">
          {it.ask.options.map((o) => {
            const chosen = it.given === o;
            const isAnswer = answered && o === it.ask.answer;
            return (
              <button key={o} className={`buddy-option ${chosen ? "chosen" : ""} ${isAnswer ? "answer" : ""}`} disabled={!live} onClick={() => onAnswer(it.id, o)}>
                {isAnswer ? <Check aria-hidden="true" /> : chosen ? <X aria-hidden="true" /> : null}
                <Markdown text={o} />
              </button>
            );
          })}
        </div>
      ) : answered ? (
        <p className="buddy-given">Your answer: {it.given}</p>
      ) : (
        <form
          className="cluster"
          style={{ gap: 8, flexWrap: "nowrap" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) onAnswer(it.id, text.trim());
          }}
        >
          <input className="input" value={text} onChange={(e) => setText(e.target.value)} placeholder="Your answer" disabled={!live} autoFocus aria-label="Your answer" />
          <button className="btn small primary" disabled={!live || !text.trim()}>
            Answer
          </button>
        </form>
      )}
      {answered && it.ask.explanation && (
        <div className="buddy-explain small muted">
          <Markdown text={it.ask.explanation} />
        </div>
      )}
    </section>
  );
}
