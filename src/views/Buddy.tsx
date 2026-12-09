import { Check, CircleAlert, Loader2, RotateCcw, Send, Square, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages";
import { Note, confirmAction, errorText, toast } from "../components/ui";
import { clearBuddy, loadBuddy, runBuddy, saveBuddy, undoCards, type BuddyItem } from "../lib/engine/buddy";
import { Markdown } from "../lib/markdown";
import { href } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";

const STARTERS = [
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
              <Item key={i} it={it} busy={busy} onAnswer={answer} undone={undone} onUndo={async (ids, key) => {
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
  undone,
  onUndo,
}: {
  it: BuddyItem;
  busy: boolean;
  onAnswer: (id: string, a: string) => void;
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
  return <QuizCard it={it} busy={busy} onAnswer={onAnswer} />;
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
