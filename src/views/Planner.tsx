import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { StateStrip, confirmAction } from "../components/ui";
import { db, fmtCatalog, uid, type Exam } from "../lib/db";
import { useAttempts, useCards, useCourses, useDocs, useExams, useNow } from "../lib/hooks";
import { buildPlan, type PlanTask } from "../lib/planner";
import { go, openDoc } from "../lib/router";
import { useSettings } from "../lib/settings";
import { DAY, daysUntil, examReadiness, fmtDate, pct, startOfDay } from "../lib/stats";

const KIND_CODE: Record<PlanTask["kind"], string> = { review: "REV", read: "READ", cards: "CARD", quiz: "QUIZ", exam: "EXAM", rest: "REST" };

function runTask(t: PlanTask) {
  if (t.kind === "review") go("review", t.docId);
  else if (t.kind === "read" && t.docId) openDoc(t.docId, "read", t.from);
  else if (t.kind === "cards" && t.docId) openDoc(t.docId, "cards");
  else if (t.kind === "quiz" && t.docId) go("practice", "quiz", t.docId);
  else if (t.kind === "exam") go("practice", "exam", t.examId);
}

const toInput = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const fromInput = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};

export default function Planner() {
  const now = useNow(60_000);
  const exams = useExams();
  const docs = useDocs() ?? [];
  const cards = useCards();
  const attempts = useAttempts();
  const settings = useSettings();
  const [editing, setEditing] = useState<Exam | "new" | null>(null);
  const [showAll, setShowAll] = useState(false);
  const upcoming = exams.filter((e) => daysUntil(e.date, now) >= 0);
  const past = exams.filter((e) => daysUntil(e.date, now) < 0);
  const plan = useMemo(() => buildPlan({ exams, docs, cards, attempts, now, horizon: 14 }), [exams, docs, cards, attempts, now]);
  const days = showAll ? plan : plan.slice(0, 14);
  const nothing = plan.every((d) => !d.tasks.length && !d.examsToday.length);

  return (
    <div className="stack loose planner">
      <header className="view-head between">
        <div className="stack tight">
          <h1 className="title">Planner</h1>
          <p className="muted measure">Add your exam dates. Folio spreads the reading, flashcards, quizzes and a mock exam across the days you have left, and keeps the plan current as you study.</p>
        </div>
        {editing === null && (
          <button className="btn primary" onClick={() => setEditing("new")}>
            <Plus aria-hidden="true" />
            Add exam
          </button>
        )}
      </header>

      {editing !== null && <ExamForm exam={editing === "new" ? undefined : editing} onDone={() => setEditing(null)} />}

      <section className="stack" aria-labelledby="ex-h">
        <h2 id="ex-h" className="caps rule-head">
          Exams
          <span className="aside mono">{upcoming.length}</span>
        </h2>
        {upcoming.length ? (
          <ul className="rows">
            {upcoming.map((e) => {
              const r = examReadiness(e, cards, now);
              const behind = r.cards > 0 && r.score < e.target && r.daysLeft <= 7;
              return (
                <li key={e.id} className="exam-line">
                  <span className="exam-count display" aria-label={`${r.daysLeft} days left`}>
                    {r.daysLeft}
                    <small className="caps">{r.daysLeft === 1 ? "day" : "days"}</small>
                  </span>
                  <div className="stack tight" style={{ minWidth: 0 }}>
                    <div className="between">
                      <span className="exam-title">{e.title}</span>
                      <span className="mono">
                        {r.cards ? `${pct(r.score)} ready` : "No cards yet"}
                        <span className="faint"> · target {pct(e.target)}</span>
                      </span>
                    </div>
                    <StateStrip counts={r.counts} legend={false} />
                    <span className="cluster mono faint" style={{ gap: 10 }}>
                      <span>{fmtDate(e.date, { weekday: "long", day: "numeric", month: "long" })}</span>
                      <span>
                        {e.docIds.length} document{e.docIds.length === 1 ? "" : "s"}
                      </span>
                      {behind && <span className="warn-text">Behind target</span>}
                    </span>
                  </div>
                  <span className="cluster" style={{ gap: 4 }}>
                    <button className="btn small" onClick={() => go("practice", "exam", e.id)}>
                      Mock exam
                    </button>
                    <button className="icon-btn" aria-label={`Edit ${e.title}`} onClick={() => setEditing(e)}>
                      <Pencil />
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={`Delete ${e.title}`}
                      onClick={async () => {
                        if (await confirmAction(`Delete ${e.title}?`, "The plan for it is removed. Your cards and documents stay.")) await db.exams.delete(e.id);
                      }}
                    >
                      <Trash2 />
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">No exams yet. Without one, the plan shows your daily reviews only.</p>
        )}
      </section>

      <section className="stack" aria-labelledby="plan-h">
        <h2 id="plan-h" className="caps rule-head">
          Day by day
          <span className="aside mono">goal {settings.dailyGoalMinutes} min / day</span>
        </h2>
        {nothing ? (
          <p className="plan-empty muted">Nothing planned for the next two weeks. Add an exam, or make flashcards, and the days fill in.</p>
        ) : (
        <ol className="plan" role="list">
          {days.map((d, i) => {
            if (!d.tasks.length && !d.examsToday.length && i > 0 && !days[i - 1].tasks.length && !days[i - 1].examsToday.length) return null;
            let runEnd = i;
            while (runEnd + 1 < days.length && !d.tasks.length && !d.examsToday.length && !days[runEnd + 1].tasks.length && !days[runEnd + 1].examsToday.length) runEnd++;
            if (runEnd > i) {
              return (
                <li key={d.day} className="plan-day">
                  <div className="plan-date">
                    <span className="caps faint">{fmtDate(d.day, { day: "numeric", month: "short" })} – {fmtDate(days[runEnd].day, { day: "numeric", month: "short" })}</span>
                  </div>
                  <p className="faint">Nothing planned.</p>
                </li>
              );
            }
            const label = i === 0 ? "Today" : i === 1 ? "Tomorrow" : fmtDate(d.day, { weekday: "long" });
            const heavy = d.minutes > settings.dailyGoalMinutes * 1.5;
            const isToday = d.day === startOfDay(now);
            return (
              <li key={d.day} className={`plan-day ${isToday ? "today" : ""}`}>
                <div className="plan-date">
                  <span className="caps">{label}</span>
                  <span className="mono faint">{fmtDate(d.day, { day: "numeric", month: "short" })}</span>
                  <span className={`mono ${heavy ? "warn-text" : "faint"}`}>{d.minutes ? `${d.minutes} min` : "Free"}</span>
                </div>
                <div className="plan-tasks">
                  {d.examsToday.map((e) => (
                    <p key={e.id} className="plan-exam caps">
                      Exam: {e.title}
                    </p>
                  ))}
                  {d.tasks.length ? (
                    <ul className="rows">
                      {d.tasks.map((t) => (
                        <li key={t.id}>
                          {isToday && t.kind !== "rest" ? (
                            <button className={`row-btn plan-task ${t.done ? "done" : ""}`} onClick={() => runTask(t)}>
                              <span className="mono faint plan-code">{KIND_CODE[t.kind]}</span>
                              <span className="grow">{t.label}</span>
                              <span className="mono faint">{t.done ? <Check aria-label="Done" /> : `${t.minutes} min`}</span>
                            </button>
                          ) : (
                            <div className="plan-task static">
                              <span className="mono faint plan-code">{KIND_CODE[t.kind]}</span>
                              <span className="grow">{t.label}</span>
                              <span className="mono faint">{t.minutes} min</span>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    !d.examsToday.length && <p className="faint">Nothing planned.</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
        )}
        {plan.length > 14 && !nothing && (
          <button className="btn small" style={{ justifySelf: "start" }} onClick={() => setShowAll((s) => !s)}>
            {showAll ? "Show two weeks" : `Show all ${plan.length} days`}
          </button>
        )}
      </section>

      {past.length > 0 && (
        <section className="stack tight" aria-labelledby="past-h">
          <h2 id="past-h" className="caps rule-head">
            Past exams
          </h2>
          <ul className="rows">
            {past
              .slice()
              .reverse()
              .map((e) => (
                <li key={e.id} className="between past-exam">
                  <span>{e.title}</span>
                  <span className="cluster" style={{ gap: 8 }}>
                    <span className="mono faint">{fmtDate(e.date)}</span>
                    <button className="icon-btn" aria-label={`Delete ${e.title}`} onClick={() => db.exams.delete(e.id)}>
                      <Trash2 />
                    </button>
                  </span>
                </li>
              ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function ExamForm({ exam, onDone }: { exam?: Exam; onDone: () => void }) {
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");
  const courses = useCourses();
  const [title, setTitle] = useState(exam?.title ?? "");
  const [date, setDate] = useState(exam ? toInput(exam.date) : toInput(Date.now() + 14 * DAY));
  const [courseId, setCourseId] = useState(exam?.courseId ?? "");
  const [docIds, setDocIds] = useState<string[]>(exam?.docIds ?? []);
  const [target, setTarget] = useState(exam?.target ?? 0.9);
  const shown = courseId ? docs.filter((d) => d.courseId === courseId || docIds.includes(d.id)) : docs;
  const valid = title.trim() && date && fromInput(date) >= startOfDay();

  return (
    <form
      className="panel stack exam-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        await db.exams.put({
          id: exam?.id ?? uid(),
          title: title.trim(),
          date: fromInput(date),
          courseId: courseId || undefined,
          docIds,
          target,
          createdAt: exam?.createdAt ?? Date.now(),
        });
        onDone();
      }}
    >
      <h2 className="title" style={{ fontSize: "1.25rem" }}>
        {exam ? "Edit exam" : "New exam"}
      </h2>
      <div className="gen-grid">
        <label className="field" style={{ gridColumn: "1 / -1" }}>
          <span className="caps">Name</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Cognitive Psychology midterm" autoFocus required />
        </label>
        <label className="field">
          <span className="caps">Date</span>
          <input className="input mono" type="date" value={date} min={toInput(Date.now())} onChange={(e) => setDate(e.target.value)} required />
        </label>
        <label className="field">
          <span className="caps">Course</span>
          <select
            className="select"
            value={courseId}
            onChange={(e) => {
              const c = e.target.value;
              setCourseId(c);
              if (c && !docIds.length) setDocIds(docs.filter((d) => d.courseId === c).map((d) => d.id));
            }}
          >
            <option value="">None</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="caps">Readiness target</span>
          <select className="select" value={target} onChange={(e) => setTarget(Number(e.target.value))}>
            {[0.7, 0.8, 0.85, 0.9, 0.95].map((t) => (
              <option key={t} value={t}>
                {pct(t)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <fieldset className="field">
        <legend className="caps">Material on this exam</legend>
        {shown.length ? (
          <ul className="rows">
            {shown.map((d) => (
              <li key={d.id}>
                <label className="check row-check">
                  <input type="checkbox" checked={docIds.includes(d.id)} onChange={(e) => setDocIds((x) => (e.target.checked ? [...x, d.id] : x.filter((y) => y !== d.id)))} />
                  <span className="cat">{fmtCatalog(d.catalog)}</span>
                  <span className="grow">{d.title}</span>
                  <span className="mono faint">{d.pageCount} pp.</span>
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No documents yet. You can add them to the exam later.</p>
        )}
      </fieldset>
      <div className="cluster">
        <button className="btn primary" type="submit" disabled={!valid}>
          <Check aria-hidden="true" />
          {exam ? "Save" : "Add exam"}
        </button>
        <button className="btn" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
