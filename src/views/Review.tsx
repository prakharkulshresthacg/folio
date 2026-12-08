import { ArrowLeft, Check, Pause, Pencil, Undo2, Zap } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { StateStrip, Working, toast } from "../components/ui";
import { coverage } from "../lib/text";
import { db, fmtCardNum, uid, type Card } from "../lib/db";
import { useCards, useDocs } from "../lib/hooks";
import { Cloze } from "../lib/markdown";
import { go, href, openDoc, useRoute } from "../lib/router";
import { useSettings } from "../lib/settings";
import { Rating, State, buildQueue, formatInterval, previewIntervals, review, type Grade } from "../lib/srs";
import { fmtDuration, memoryCounts, newIntroducedToday, pct, startOfDay } from "../lib/stats";
import { Tex } from "../lib/math";
import { award, cardXp, rankOf, revoke, sfx, stamp, useGame } from "../lib/game";

const GRADES: { g: Grade; label: string; key: string; cls: string }[] = [
  { g: Rating.Again as Grade, label: "Again", key: "1", cls: "again" },
  { g: Rating.Hard as Grade, label: "Hard", key: "2", cls: "hard" },
  { g: Rating.Good as Grade, label: "Good", key: "3", cls: "good" },
  { g: Rating.Easy as Grade, label: "Easy", key: "4", cls: "easy" },
];

const LEARN_AHEAD = 20 * 60_000;
const TYPE_KEY = "folio.review.type";

interface UndoEntry {
  before: Card;
  reviewId: string;
  queue: string[];
  stats: Stats;
  combo: number;
  marks: Mark[];
  xp: number;
}

type Mark = "ok" | "miss";

interface Stats {
  done: number;
  again: number;
  ms: number;
  shaky: string[];
}

type Phase = { kind: "loading" } | { kind: "empty"; nextDue: number | null } | { kind: "run" } | { kind: "done" };

export default function Review() {
  const route = useRoute();
  const docId = route.parts[0] && route.parts[0] !== "all" ? route.parts[0] : undefined;
  const ahead = route.query.get("ahead") === "1";
  const limit = Number(route.query.get("limit")) || 0;
  const game = useGame();
  const settings = useSettings();
  const docs = useDocs() ?? [];
  const docById = useMemo(() => new Map(docs.map((d) => [d.id, d])), [docs]);
  const deckDoc = docId ? docById.get(docId) : undefined;
  const live = useCards(docId);
  const byId = useMemo(() => new Map(live.map((c) => [c.id, c])), [live]);

  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [queue, setQueue] = useState<string[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [editing, setEditing] = useState(false);
  const [typeMode, setTypeMode] = useState(() => localStorage.getItem(TYPE_KEY) === "1");
  const [typed, setTyped] = useState("");
  const [stats, setStats] = useState<Stats>({ done: 0, again: 0, ms: 0, shaky: [] });
  const undo = useRef<UndoEntry[]>([]);
  const shownAt = useRef(Date.now());
  const sessionStart = useRef(Date.now());
  const busy = useRef(false);
  const [combo, setCombo] = useState(0);
  const [best, setBest] = useState(0);
  const [comboFx, setComboFx] = useState<{ k: number; kind: "bump" | "broke" | "" }>({ k: 0, kind: "" });
  const [marks, setMarks] = useState<Mark[]>([]);
  const [xp, setXp] = useState(0);
  const total = useRef(0);
  const xpRef = useRef(0);
  xpRef.current = xp;
  const [nonce, setNonce] = useState(0);

  // Build the queue once per visit, from a snapshot, so grading does not reshuffle it.
  useEffect(() => {
    let alive = true;
    setPhase({ kind: "loading" });
    (async () => {
      const cards = docId ? await db.cards.where("docId").equals(docId).toArray() : await db.cards.toArray();
      const today = await db.reviews.where("at").aboveOrEqual(startOfDay()).toArray();
      const now = Date.now();
      let q: Card[];
      if (ahead) {
        q = cards.filter((c) => !c.suspended && c.state !== State.New && c.due > now).sort((a, b) => a.due - b.due).slice(0, 50);
      } else {
        q = buildQueue(cards, newIntroducedToday(today, now), settings.newPerDay, now);
      }
      if (limit > 0) q = q.slice(0, limit);
      if (!alive) return;
      undo.current = [];
      sessionStart.current = Date.now();
      setStats({ done: 0, again: 0, ms: 0, shaky: [] });
      setCombo(0);
      setBest(0);
      setMarks([]);
      setXp(0);
      total.current = q.length;
      setQueue(q.map((c) => c.id));
      if (q.length) {
        shownAt.current = Date.now();
        setPhase({ kind: "run" });
      } else {
        const future = cards.filter((c) => !c.suspended && c.state !== State.New).map((c) => c.due);
        setPhase({ kind: "empty", nextDue: future.length ? Math.min(...future) : null });
      }
    })();
    return () => {
      alive = false;
    };
    // Settings changes mid-session should not rebuild the queue.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, ahead, limit, nonce]);

  const currentId = queue[0];
  const card = currentId ? byId.get(currentId) : undefined;

  // A card deleted or paused elsewhere drops out of the queue.
  useEffect(() => {
    if (phase.kind !== "run" || !currentId || !live.length) return;
    const c = byId.get(currentId);
    if (!c || c.suspended) setQueue((q) => q.filter((id) => id !== currentId));
  }, [phase.kind, currentId, byId, live.length]);

  useEffect(() => {
    if (phase.kind === "run" && queue.length === 0) {
      setPhase({ kind: "done" });
      if (stats.done >= 5) stamp("session", `+${xp} XP`, `${stats.done} cards${best >= 3 ? ` · best combo ×${best}` : ""}`);
    }
    // Fires once, when the queue empties.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase.kind, queue.length]);

  const intervals = useMemo(() => (card ? previewIntervals(card, Date.now(), settings.retention) : null), [card, settings.retention]);

  const reveal = useCallback(() => setRevealed(true), []);

  const grade = useCallback(
    async (g: Grade) => {
      if (!card || busy.current) return;
      busy.current = true;
      const now = Date.now();
      const ms = Math.min(now - shownAt.current, 5 * 60_000);
      const next = review(card, g, now, settings.retention);
      const rid = uid();
      undo.current.push({ before: card, reviewId: rid, queue, stats, combo, marks, xp });
      if (undo.current.length > 20) undo.current.shift();
      await db.transaction("rw", db.cards, db.reviews, async () => {
        await db.cards.update(card.id, next);
        await db.reviews.add({ id: rid, cardId: card.id, docId: card.docId, rating: g, state: card.state, at: now, ms });
      });
      const rest = queue.slice(1);
      // Learning steps come back in this session if they fall due soon.
      const requeue = next.due - now < LEARN_AHEAD && !rest.includes(card.id);
      setQueue(requeue ? [...rest, card.id] : rest);
      setStats((s) => ({
        done: s.done + 1,
        again: s.again + (g === Rating.Again ? 1 : 0),
        ms: s.ms + ms,
        shaky: g === Rating.Again && !s.shaky.includes(card.id) ? [...s.shaky, card.id] : s.shaky,
      }));
      // Reward: Good and Easy build the combo, Again breaks it.
      const kept = g >= (Rating.Good as Grade);
      const nextCombo = kept ? combo + 1 : g === (Rating.Again as Grade) ? 0 : combo;
      const gained = cardXp(g as 1 | 2 | 3 | 4, nextCombo);
      setCombo(nextCombo);
      setBest((b) => Math.max(b, nextCombo));
      setComboFx((f) => ({ k: f.k + 1, kind: kept ? "bump" : g === (Rating.Again as Grade) && combo >= 3 ? "broke" : "" }));
      setMarks((m) => [...m, g === (Rating.Again as Grade) ? "miss" : "ok"]);
      setXp((x) => x + gained);
      if (g === (Rating.Again as Grade)) sfx.miss();
      award(gained, "card", document.querySelector(`.grade.${GRADES.find((x) => x.g === g)?.cls}`), { combo: nextCombo, quiet: g === (Rating.Again as Grade) });
      setRevealed(false);
      setTyped("");
      shownAt.current = Date.now();
      busy.current = false;
    },
    [card, queue, stats, settings.retention, combo, marks, xp],
  );

  const undoLast = useCallback(async () => {
    const u = undo.current.pop();
    if (!u) return;
    await db.transaction("rw", db.cards, db.reviews, async () => {
      await db.cards.put(u.before);
      await db.reviews.delete(u.reviewId);
    });
    setQueue(u.queue);
    setStats(u.stats);
    setCombo(u.combo);
    setMarks(u.marks);
    revoke(xpRef.current - u.xp);
    setXp(u.xp);
    setRevealed(true);
    setPhase({ kind: "run" });
    shownAt.current = Date.now();
  }, []);

  const pauseCard = useCallback(async () => {
    if (!card) return;
    await db.cards.update(card.id, { suspended: true });
    toast("Card paused. It stays out of reviews until you resume it in its deck.");
    setQueue((q) => q.filter((id) => id !== card.id));
    setRevealed(false);
    setTyped("");
  }, [card]);

  useEffect(() => {
    if (phase.kind !== "run" || editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement;
      const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable;
      if (typing) {
        if (e.key === "Enter" && !revealed && t.dataset.answer) {
          e.preventDefault();
          reveal();
        }
        return;
      }
      if (!revealed && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        reveal();
      } else if (revealed) {
        const hit = GRADES.find((x) => x.key === e.key);
        if (hit) {
          e.preventDefault();
          grade(hit.g);
        } else if (e.key === " ") {
          e.preventDefault();
          grade(Rating.Good as Grade);
        }
      }
      if (e.key === "z" || e.key === "u") undoLast();
      if (e.key === "e") setEditing(true);
      if (e.key === "p") pauseCard();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase.kind, editing, revealed, reveal, grade, undoLast, pauseCard]);

  const title = deckDoc ? deckDoc.title : "All decks";
  const remaining = queue.map((id) => byId.get(id)).filter((c): c is Card => !!c);
  const minutes = stats.ms / 60_000;

  if (phase.kind === "loading") return <Working label="Building today's queue" />;

  if (phase.kind === "empty") {
    return (
      <div className="review-shell">
        <ReviewHead title={title} />
        <div className="empty stack">
          <p className="display" style={{ fontSize: "clamp(2.4rem, 6vw, 4rem)" }}>
            0 due
          </p>
          <p className="muted measure">
            {live.length === 0
              ? "No flashcards yet. Open a document and make a set from its pages, or select any sentence while reading and choose Make card."
              : phase.nextDue
                ? `Nothing is due ${deckDoc ? "in this deck " : ""}right now. The next card comes back in ${formatInterval(phase.nextDue - Date.now())}.`
                : "Every card here is new and today's new-card limit is reached. Raise it in Settings, or come back tomorrow."}
          </p>
          <div className="cluster">
            {live.length === 0 ? (
              <a className="btn primary" href={href("library")}>
                Open the library
              </a>
            ) : (
              <>
                <a className="btn primary" href={href("practice")}>
                  Practise instead
                </a>
                {phase.nextDue && (
                  <a className="btn" href={`${href("review", docId ?? "all")}?ahead=1`}>
                    Review ahead
                  </a>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (phase.kind === "done") {
    const againRate = stats.done ? stats.again / stats.done : 0;
    const shakyCards = stats.shaky.map((id) => byId.get(id)).filter((c): c is Card => !!c);
    return (
      <div className="review-shell">
        <ReviewHead title={title} />
        <section className="stack loose">
          <div className="stack tight">
            <p className="display" style={{ fontSize: "clamp(2.4rem, 6vw, 4rem)" }}>
              {stats.done} reviewed
            </p>
            <p className="muted">{stats.done ? "Session complete. Those cards are scheduled for the day you are about to forget them." : "Nothing left in this session."}</p>
          </div>
          {stats.done > 0 && (
            <div className="xp-tally">
              <span className="display">+{xp} XP</span>
              {best >= 3 && <span className="mono">Best combo ×{best}</span>}
              <span className="mono">
                LV {game.level} {rankOf(game.level)} · {game.span - game.into} XP to LV {game.level + 1}
              </span>
              <span className="mono">{game.todayXp >= game.goal ? "Today's goal met" : `${game.goal - game.todayXp} XP to today's goal`}</span>
            </div>
          )}
          {stats.done > 0 && (
            <dl className="readout">
              <div>
                <dt className="caps">Time</dt>
                <dd>{fmtDuration(Math.max(1, minutes))}</dd>
              </div>
              <div>
                <dt className="caps">Remembered</dt>
                <dd>{pct(1 - againRate)}</dd>
              </div>
              <div>
                <dt className="caps">Per card</dt>
                <dd>{Math.round(stats.ms / Math.max(1, stats.done) / 1000)} s</dd>
              </div>
            </dl>
          )}
          {shakyCards.length > 0 && (
            <section className="stack tight" aria-labelledby="shaky-h">
              <h2 id="shaky-h" className="caps rule-head">
                Forgot this session
                <span className="aside mono">{shakyCards.length}</span>
              </h2>
              <ul className="rows">
                {shakyCards.slice(0, 8).map((c) => (
                  <li key={c.id} className="shaky-row">
                    <span className="cat">{fmtCardNum(c.docId ? docById.get(c.docId)?.catalog : undefined, c.num)}</span>
                    <span className="grow">{c.kind === "cloze" ? <Cloze text={c.front} reveal /> : <Tex text={c.front} />}</span>
                    {c.docId && c.page && (
                      <button className="btn small" onClick={() => openDoc(c.docId!, "read", c.page)}>
                        Read p.{c.page}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="cluster">
            <button
              className="btn primary"
              onClick={() => {
                const h = `${href("review", docId ?? "all")}?limit=5`;
                if (location.hash === h) setNonce((n) => n + 1);
                else location.hash = h;
              }}
            >
              <Zap aria-hidden="true" />
              5 more cards
            </button>
            <a className="btn" href={href("today")}>
              Back to Today
            </a>
            {undo.current.length > 0 && (
              <button className="btn" onClick={undoLast}>
                <Undo2 aria-hidden="true" />
                Undo last
              </button>
            )}
          </div>
        </section>
      </div>
    );
  }

  if (!card) return <Working label="Loading card" />;
  const doc = card.docId ? docById.get(card.docId) : undefined;
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const verdict = typeMode && revealed && typed.trim() ? (norm(typed) === norm(card.back) ? 1 : coverage(typed, card.back).score) : null;

  return (
    <div className="review-shell">
      <ReviewHead title={title}>
        <span className="cluster" style={{ gap: 12 }}>
          <span
            key={comboFx.k}
            className={`combo mono ${combo >= 8 ? "fire" : combo >= 3 ? "hot" : combo > 0 ? "on" : ""} ${comboFx.kind}`}
            aria-label={`Combo ${combo}`}
            title="Answer Good or Easy in a row to build a combo. Every 3 adds bonus XP."
          >
            <Zap aria-hidden="true" width={14} height={14} />
            <b>×{combo}</b>
          </span>
          <span className="mono faint" aria-live="polite">
            {stats.done} done · {remaining.length} left · +{xp} XP
          </span>
        </span>
      </ReviewHead>
      <SessionTrack marks={marks} left={remaining.length} total={total.current} />
      <StateStrip counts={memoryCounts(remaining)} legend={false} compact />

      {editing ? (
        <EditCard card={card} onDone={() => setEditing(false)} />
      ) : (
        <article key={`${card.id}-${stats.done}`} className={`flash enter ${revealed ? "open" : ""}`} aria-label="Flashcard">
          <header className="flash-meta">
            <span className="cat">{fmtCardNum(doc?.catalog, card.num)}</span>
            {doc && <span className="faint flash-doc">{doc.title}</span>}
            <span className="grow" />
            {card.state === State.New && <span className="tag">New</span>}
            {card.lapses >= 3 && <span className="tag shaky">Forgotten {card.lapses}×</span>}
          </header>
          <div className="flash-front">{card.kind === "cloze" ? <Cloze text={card.front} reveal={revealed} /> : <Tex text={card.front} />}</div>
          {typeMode && !revealed && (
            <input
              className="input flash-type"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Type your answer, then press Enter"
              aria-label="Your answer"
              data-answer="1"
              autoFocus
            />
          )}
          {revealed && (
            <div className="flash-back">
              {card.kind === "basic" && <p><Tex text={card.back} /></p>}
              {verdict !== null && (
                <p className={`typed-verdict mono ${verdict >= 0.7 ? "ok" : "off"}`}>
                  You wrote: {typed} · {verdict >= 0.7 ? "matches" : verdict >= 0.35 ? "partly matches" : "does not match"}
                </p>
              )}
              {doc && card.page && (
                <button className="link mono" onClick={() => openDoc(doc.id, "read", card.page)}>
                  Read it on page {card.page}
                </button>
              )}
            </div>
          )}
        </article>
      )}

      {!editing && (
        <div className="grade-bar">
          {!revealed ? (
            <button className="btn primary block reveal-btn" onClick={reveal}>
              Show answer
              <kbd className="keys">Space</kbd>
            </button>
          ) : (
            <div className="grades" role="group" aria-label="How well did you remember?">
              {GRADES.map((x) => (
                <button key={x.g} className={`grade ${x.cls}`} onClick={() => grade(x.g)}>
                  <span className="grade-label">{x.label}</span>
                  <span className="mono grade-when">{intervals?.[x.g]}</span>
                  <kbd className="keys">{x.key}</kbd>
                </button>
              ))}
            </div>
          )}
          <div className="cluster review-tools">
            <button className="btn small ghost" onClick={undoLast} disabled={!undo.current.length} title="Undo (Z)">
              <Undo2 aria-hidden="true" />
              Undo
            </button>
            <button className="btn small ghost" onClick={() => setEditing(true)} title="Edit (E)">
              <Pencil aria-hidden="true" />
              Edit
            </button>
            <button className="btn small ghost" onClick={pauseCard} title="Pause (P)">
              <Pause aria-hidden="true" />
              Pause card
            </button>
            <label className="check">
              <input
                type="checkbox"
                checked={typeMode}
                onChange={(e) => {
                  setTypeMode(e.target.checked);
                  localStorage.setItem(TYPE_KEY, e.target.checked ? "1" : "0");
                }}
              />
              Type answers
            </label>
          </div>
        </div>
      )}
    </div>
  );
}

/** One block per card in the session: white remembered, red forgotten, yellow now. */
function SessionTrack({ marks, left, total }: { marks: Mark[]; left: number; total: number }) {
  const n = Math.max(total, marks.length + left);
  if (n > 80 || n < 2) return null;
  return (
    <div className="session-track" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < marks.length ? (marks[i] === "miss" ? "miss" : "done") : i === marks.length ? "now" : ""} />
      ))}
    </div>
  );
}

function ReviewHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="between review-head">
      <div className="cluster" style={{ gap: 10, minWidth: 0 }}>
        <button className="icon-btn" aria-label="Leave review" onClick={() => (history.length > 1 ? history.back() : go("today"))}>
          <ArrowLeft />
        </button>
        <h1 className="title review-title">{title}</h1>
      </div>
      {children}
    </header>
  );
}

function EditCard({ card, onDone }: { card: Card; onDone: () => void }) {
  const [front, setFront] = useState(card.front);
  const [back, setBack] = useState(card.back);
  return (
    <form
      className="flash stack tight"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!front.trim() || !back.trim()) return;
        await db.cards.update(card.id, { front: front.trim(), back: back.trim(), kind: /\{\{[^}]+\}\}/.test(front) ? "cloze" : "basic" });
        onDone();
      }}
      onKeyDown={(e) => e.key === "Escape" && onDone()}
    >
      <label className="field">
        <span className="caps">Front</span>
        <textarea className="textarea" value={front} onChange={(e) => setFront(e.target.value)} autoFocus style={{ minHeight: 90 }} />
      </label>
      <label className="field">
        <span className="caps">Back</span>
        <textarea className="textarea" value={back} onChange={(e) => setBack(e.target.value)} style={{ minHeight: 90 }} />
      </label>
      <div className="cluster">
        <button className="btn small primary" type="submit">
          <Check aria-hidden="true" />
          Save
        </button>
        <button className="btn small" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

