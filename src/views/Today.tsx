import { ArrowRight, BookOpen, Dices, Play, Zap } from "lucide-react";
import { useMemo, useState } from "react";
import { StudyPrint, spokeText } from "../components/StudyPrint";
import { Datum, StateStrip, Working } from "../components/ui";
import { fmtCatalog } from "../lib/db";
import { useGame } from "../lib/game";
import { useAttempts, useCards, useDocs, useExams, useNow, useReviews } from "../lib/hooks";
import { buildPlan, type PlanTask } from "../lib/planner";
import { go, href, openDoc } from "../lib/router";
import { useSettings } from "../lib/settings";
import { buildQueue, isDue } from "../lib/srs";
import { examReadiness, fmtDate, meanRecall, memoryCounts, newIntroducedToday, pagePoints, pct, type PagePoint } from "../lib/stats";

export default function Today() {
  const docs = useDocs();
  const cards = useCards();
  const exams = useExams();
  const reviews = useReviews(2);
  const attempts = useAttempts();
  const settings = useSettings();
  const now = useNow();
  const game = useGame();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [focusPt, setFocusPt] = useState<PagePoint | null>(null);

  const due = useMemo(() => cards.filter((c) => isDue(c, now)), [cards, now]);
  const queue = useMemo(
    () => buildQueue(cards, newIntroducedToday(reviews, now), settings.newPerDay, now),
    [cards, reviews, settings.newPerDay, now],
  );
  const plan = useMemo(
    () => (docs ? buildPlan({ exams, docs, cards, attempts, now, horizon: 1 })[0] : undefined),
    [exams, docs, cards, attempts, now],
  );

  if (!docs) return <Working label="Opening your catalogue" />;

  const current = docs.find((d) => d.id === pickedId) ?? docs[0];
  const currentCards = current ? cards.filter((c) => c.docId === current.id) : [];
  const points = current ? pagePoints(current, currentCards, now) : [];
  const upcoming = exams.filter((e) => e.date >= now - 86_400_000).slice(0, 4);
  const newCount = queue.length - due.length;
  const minutes = Math.max(1, Math.round(queue.length * 0.2));
  const docsWithoutCards = docs.filter((d) => d.status === "ready" && !cards.some((c) => c.docId === d.id));

  const tasks: (PlanTask & { code: string })[] = [];
  const dueByDoc = new Map<string, number>();
  for (const c of due) dueByDoc.set(c.docId ?? "", (dueByDoc.get(c.docId ?? "") ?? 0) + 1);
  for (const [docId, n] of [...dueByDoc].sort((a, b) => b[1] - a[1])) {
    const d = docs.find((x) => x.id === docId);
    tasks.push({ id: `r${docId}`, kind: "review", code: d ? fmtCatalog(d.catalog) : "CARDS", label: `Review ${n} card${n === 1 ? "" : "s"}${d ? ` from ${d.title}` : ""}`, minutes: Math.ceil(n * 0.2), docId });
  }
  for (const t of plan?.tasks ?? []) {
    if (t.kind === "review") continue;
    const d = t.docId ? docs.find((x) => x.id === t.docId) : undefined;
    tasks.push({ ...t, code: d ? fmtCatalog(d.catalog) : t.kind === "exam" ? "EXAM" : "PLAN" });
  }

  const runTask = (t: PlanTask) => {
    if (t.kind === "review") go("review", t.docId);
    else if (t.kind === "read" && t.docId) openDoc(t.docId, "read", t.from);
    else if (t.kind === "cards" && t.docId) openDoc(t.docId, "cards");
    else if (t.kind === "quiz" && t.docId) go("practice", "quiz", t.docId);
    else if (t.kind === "exam") go("practice", "exam", t.examId);
    else go("planner");
  };

  let primary: { label: string; sub: string; run: () => void; disabled?: boolean };
  if (queue.length) {
    primary = {
      label: "Start session",
      sub: `${due.length} due${newCount > 0 ? ` + ${newCount} new` : ""} · about ${minutes} min`,
      run: () => go("review"),
    };
  } else if (docsWithoutCards.length) {
    const d = docsWithoutCards[0];
    primary = { label: "Break down & make cards", sub: d.id === current?.id ? `${d.pageCount} pages, about ${Math.max(2, Math.round(d.wordCount / 250))} min to read` : `${fmtCatalog(d.catalog)} · ${d.title}`, run: () => openDoc(d.id, "breakdown") };
  } else if (!docs.length) {
    primary = { label: "Add material", sub: "A PDF, notes, or a lecture recording", run: () => go("library", "add") };
  } else {
    primary = { label: "Practise", sub: "Nothing due. A quiz keeps it fresh.", run: () => go("practice") };
  }

  return (
    <div className="today">
      <section className="today-left" aria-labelledby="due-head">
        <div className="due-block">
          <h1 id="due-head" className="sr-only">
            Today
          </h1>
          <div className="due-numeral display" aria-label={`${due.length} cards due`}>
            {String(due.length).padStart(2, "0")}
          </div>
          <div className="due-caption">
            <span className="caps">{due.length === 1 ? "Card due" : "Cards due"}</span>
            <span className="mono faint">
              {newCount > 0 ? `${newCount} new ready` : "No new cards waiting"} · {fmtDate(now, { weekday: "long" })}
            </span>
          </div>
        </div>

        <div className="start">
          <button className="btn primary start-btn" onClick={primary.run} disabled={primary.disabled}>
            <Play aria-hidden="true" />
            {primary.label}
          </button>
          <span className="mono muted">{primary.sub}</span>
        </div>

        <GoalLine todayXp={game.todayXp} goal={game.goal} streak={game.streak.days} today={game.streak.today} />

        {(queue.length > 0 || current || tasks.length > 1) && (
          <div className="quick-wins" role="group" aria-label="Small ways to start">
            <span className="mono faint">
              Too much? Start tiny:
            </span>
            {queue.length > 0 && (
              <a className="quick-win" href={`${href("review", "all")}?limit=3`}>
                <Zap aria-hidden="true" />
                3 cards
                <span className="mono">1 min</span>
              </a>
            )}
            {current && current.pageCount > 0 && (
              <button className="quick-win" onClick={() => openDoc(current.id, "read", firstUnread(current.readPages, current.pageCount))}>
                <BookOpen aria-hidden="true" />
                Read 1 page
                <span className="mono">2 min</span>
              </button>
            )}
            {tasks.length > 1 && (
              <button className="quick-win" onClick={() => runTask(tasks[Math.floor(Math.random() * Math.min(tasks.length, 7))])}>
                <Dices aria-hidden="true" />
                Pick one for me
              </button>
            )}
          </div>
        )}

        <section aria-labelledby="list-head" className="stack tight">
          <h2 id="list-head" className="caps rule-head">
            Today’s list
            {tasks.length > 0 && <span className="aside mono">≈ {tasks.reduce((s, t) => s + (t.done ? 0 : t.minutes), 0)} min</span>}
          </h2>
          {tasks.length ? (
            <ol className="rows task-rows">
              {tasks.slice(0, 7).map((t, i) => (
                <li key={t.id}>
                  <button className="row-btn task" onClick={() => runTask(t)} aria-label={`${t.label}, about ${t.minutes} minutes`}>
                    <span className="mono faint">{String(i + 1).padStart(2, "0")}</span>
                    <span className="cat muted">{t.code}</span>
                    <span className={`task-label ${t.done ? "done" : ""}`}>{t.label}</span>
                    <span className="mono faint">{t.done ? "Done" : `${t.minutes} min`}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted">Nothing scheduled. Add an exam date in the Planner and Folio lays out each day.</p>
          )}
        </section>

        <section aria-labelledby="exam-head" className="stack tight">
          <h2 id="exam-head" className="caps rule-head">
            Exams
          </h2>
          {upcoming.length ? (
            <ul className="rows">
              {upcoming.map((e) => {
                const r = examReadiness(e, cards, now);
                return (
                  <li key={e.id}>
                    <a className="row-btn exam-row" href={href("planner")}>
                      <span className="exam-count display" aria-label={`${r.daysLeft} days left`}>
                        {Math.max(0, r.daysLeft)}
                        <small className="caps">{r.daysLeft === 1 ? "day" : "days"}</small>
                      </span>
                      <span className="stack tight" style={{ minWidth: 0 }}>
                        <span className="between">
                          <span className="exam-title">{e.title}</span>
                          <span className="mono">{r.cards ? `${pct(r.score)} ready` : "No cards"}</span>
                        </span>
                        <StateStrip counts={r.counts} legend={false} />
                        <span className="mono faint">{fmtDate(e.date)}</span>
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : (
            <a className="link" href={href("planner")}>
              Add an exam date
              <ArrowRight aria-hidden="true" />
            </a>
          )}
        </section>
      </section>

      <section className="today-right" aria-labelledby="print-head">
        {current ? (
          <>
            <div className="print-stage">
              <StudyPrint
                key={current.id}
                points={points}
                cards={currentCards}
                label={`Study print of ${current.title}: one spoke per page, length is recall. Use arrow keys to read a page, Enter to open it.`}
                onOpenPage={(p) => openDoc(current.id, "read", p)}
                onFocusPage={setFocusPt}
              />
              <p className="print-readline mono" aria-live="polite">
                {spokeText(focusPt, current.pageCount)}
              </p>
            </div>
            <aside className="print-data">
              <h2 id="print-head" className="print-cat display">
                {fmtCatalog(current.catalog)}
              </h2>
              <p className="print-title caps">{current.title}</p>
              <StateStrip counts={memoryCounts(currentCards, now)} compact />
              <dl className="readout">
                <Datum label="Pages" value={current.pageCount} />
                <Datum label="Read" value={`${current.readPages?.length ?? 0} / ${current.pageCount}`} />
                <Datum label="Cards" value={currentCards.length} />
                <Datum label="Recall now" value={currentCards.length ? pct(meanRecall(currentCards, now)) : "—"} />
              </dl>
              <button className="btn block" onClick={() => openDoc(current.id)}>
                Open document
                <ArrowRight aria-hidden="true" />
              </button>
              {docs.length > 1 && (
                <nav aria-label="Switch document" className="cat-switch">
                  {docs.slice(0, 6).map((d) => (
                    <button
                      key={d.id}
                      className="cat"
                      aria-pressed={d.id === current.id}
                      onClick={() => {
                        setPickedId(d.id);
                        setFocusPt(null);
                      }}
                      title={d.title}
                    >
                      {String(d.catalog).padStart(3, "0")}
                    </button>
                  ))}
                </nav>
              )}
            </aside>
          </>
        ) : (
          <div className="empty">
            <h2 id="print-head" className="title">
              Your catalogue is empty
            </h2>
            <p>Add a PDF or paste notes. Each document gets a catalogue number and a study print that fills in as you review.</p>
            <a className="btn primary" href={href("library", "add")}>
              Add material
            </a>
          </div>
        )}
      </section>
    </div>
  );
}

function firstUnread(read: number[] | undefined, pages: number): number {
  const done = new Set(read ?? []);
  for (let p = 1; p <= pages; p++) if (!done.has(p)) return p;
  return 1;
}

/** Today's XP goal in five blocks, and what it means for the streak. */
function GoalLine({ todayXp, goal, streak, today }: { todayXp: number; goal: number; streak: number; today: boolean }) {
  const filled = Math.min(5, Math.floor((todayXp / Math.max(1, goal)) * 5));
  const met = todayXp >= goal;
  const left = goal - todayXp;
  const text = met
    ? streak > 1
      ? `Goal met. ${streak}-day streak, safe until tomorrow.`
      : "Goal met. Do it again tomorrow to start a streak."
    : streak > 0 && !today
      ? `${left} XP keeps your ${streak}-day streak alive. About ${Math.max(1, Math.ceil(left / 3))} cards.`
      : `${left} XP to today's goal. About ${Math.max(1, Math.ceil(left / 3))} cards.`;
  return (
    <div className={`xp-goal ${met ? "met" : ""}`}>
      <div className="between">
        <span className="caps">Today’s goal</span>
        <span className="mono">
          {todayXp} / {goal} XP
        </span>
      </div>
      <div className="goal-track" aria-hidden="true">
        {Array.from({ length: 5 }, (_, i) => (
          <i key={i} className={i < filled ? "on" : ""} />
        ))}
      </div>
      <span className="mono muted">{text}</span>
    </div>
  );
}
