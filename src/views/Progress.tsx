import { useMemo, useState, type ReactNode } from "react";
import { dayKey, rankOf, useGame, xpForLevel } from "../lib/game";
import { StateStrip } from "../components/ui";
import { fmtCatalog } from "../lib/db";
import { useAttempts, useCards, useDocs, useNow, useReviews, useSessions } from "../lib/hooks";
import { href, openDoc } from "../lib/router";
import { useSettings } from "../lib/settings";
import { dueForecast } from "../lib/srs";
import { DAY, dailyCounts, fmtDate, fmtDuration, meanRecall, memoryCounts, minutesOn, pct, retentionRate, reviewedToday, startOfDay } from "../lib/stats";

const WEEKS = 26;

export default function Progress() {
  const now = useNow(60_000);
  const settings = useSettings();
  const cards = useCards();
  const reviews = useReviews(WEEKS * 7 + 7);
  const sessions = useSessions(WEEKS * 7 + 7);
  const attempts = useAttempts();
  const docs = (useDocs() ?? []).filter((d) => d.status === "ready");

  const today = startOfDay(now);
  const counts = memoryCounts(cards, now);
  const live = cards.filter((c) => !c.suspended).length;
  const minutesToday = minutesOn(today, reviews, sessions);
  const retention = retentionRate(reviews, now);
  const recent = attempts.filter((a) => a.at >= now - 30 * DAY && a.mode !== "match");
  const quizAvg = recent.length ? recent.reduce((s, a) => s + a.score / Math.max(1, a.total), 0) / recent.length : null;

  const heat = useMemo(() => dailyCounts(reviews, WEEKS * 7, now), [reviews, now]);
  const forecast = useMemo(() => dueForecast(cards, 14, now), [cards, now]);
  const minutes = useMemo(
    () => Array.from({ length: 14 }, (_, i) => today - (13 - i) * DAY).map((d) => ({ day: d, value: minutesOn(d, reviews, sessions) })),
    [reviews, sessions, today],
  );

  const game = useGame();

  return (
    <div className="stack loose progress">
      <header className="view-head">
        <h1 className="title">Progress</h1>
      </header>

      <LevelPanel />

      <dl className="tiles">
        <Tile label="Streak" value={`${game.streak.days}`} unit={game.streak.days === 1 ? "day" : "days"} sub={game.streak.today ? "Safe for today" : game.streak.days ? `${game.goal - game.todayXp} XP keeps it alive` : `Earn ${game.goal} XP today to start one`} />
        <Tile label="Today" value={fmtDuration(minutesToday)} sub={`Goal ${fmtDuration(settings.dailyGoalMinutes)}`} meter={minutesToday / Math.max(1, settings.dailyGoalMinutes)} />
        <Tile label="Reviewed today" value={`${reviewedToday(reviews, now)}`} unit="cards" sub={`${forecast[0]} still due`} />
        <Tile label="Retention, 30 days" value={retention === null ? "–" : pct(retention)} sub={retention === null ? "Needs a few more reviews" : `Target ${pct(settings.retention)}`} />
        <Tile label="Quiz average, 30 days" value={quizAvg === null ? "–" : pct(quizAvg)} sub={`${recent.length} quiz${recent.length === 1 ? "" : "zes"} and exams`} />
      </dl>

      <section className="stack" aria-labelledby="mem-h">
        <h2 id="mem-h" className="caps rule-head">
          Memory
          <span className="aside mono">
            {live} cards · {pct(meanRecall(cards, now))} recall now
          </span>
        </h2>
        <StateStrip counts={counts} />
      </section>

      <section className="stack" aria-labelledby="heat-h">
        <Chart
          id="heat-h"
          title="Reviews, last 26 weeks"
          aside={`${heat.reduce((s, d) => s + d.count, 0)} reviews`}
          table={
            <DataTable
              head={["Day", "Reviews"]}
              rows={heat
                .filter((d) => d.count)
                .reverse()
                .map((d) => [fmtDate(d.day, { weekday: "short", day: "numeric", month: "short", year: "numeric" }), String(d.count)])}
              empty="No reviews in this period."
            />
          }
        >
          <Heatmap days={heat} />
        </Chart>
      </section>

      <div className="chart-pair">
        <section className="stack" aria-labelledby="due-h">
          <Chart
            id="due-h"
            title="Cards due, next 14 days"
            aside={`${forecast.reduce((a, b) => a + b, 0)} total`}
            table={<DataTable head={["Day", "Due"]} rows={forecast.map((n, i) => [i === 0 ? "Today (incl. overdue)" : fmtDate(today + i * DAY), String(n)])} />}
          >
            <Bars
              values={forecast.map((n, i) => ({ key: i, value: n, label: i === 0 ? "Today" : fmtDate(today + i * DAY, { weekday: "narrow" }), tip: `${i === 0 ? "Today, with overdue" : fmtDate(today + i * DAY)}: ${n} due` }))}
              unit="cards"
              empty="Nothing due in the next 14 days."
            />
          </Chart>
        </section>
        <section className="stack" aria-labelledby="min-h">
          <Chart
            id="min-h"
            title="Minutes studied, last 14 days"
            aside={`${fmtDuration(minutes.reduce((s, m) => s + m.value, 0))}`}
            table={<DataTable head={["Day", "Minutes"]} rows={minutes.map((m) => [fmtDate(m.day), String(m.value)])} />}
          >
            <Bars
              values={minutes.map((m, i) => ({
                key: m.day,
                value: m.value,
                label: i === 13 ? "Today" : fmtDate(m.day, { weekday: "narrow" }),
                tip: `${fmtDate(m.day)}: ${fmtDuration(m.value)}`,
                hit: m.value >= settings.dailyGoalMinutes,
              }))}
              goal={settings.dailyGoalMinutes}
              unit="min"
              empty="No study time recorded in the last 14 days. Reviews and Focus blocks count."
            />
          </Chart>
        </section>
      </div>

      <section className="stack" aria-labelledby="docs-h">
        <h2 id="docs-h" className="caps rule-head">
          By document
          <span className="aside mono">{docs.length}</span>
        </h2>
        {docs.length ? (
          <ul className="rows doc-progress">
            {docs.map((d) => {
              const mine = cards.filter((c) => c.docId === d.id);
              const read = d.readPages?.length ?? 0;
              return (
                <li key={d.id}>
                  <button className="row-btn doc-prog-row" onClick={() => openDoc(d.id, "cards")}>
                    <span className="cat">{fmtCatalog(d.catalog)}</span>
                    <span className="stack tight" style={{ minWidth: 0, gap: 6 }}>
                      <span className="doc-prog-title">{d.title}</span>
                      <StateStrip counts={memoryCounts(mine, now)} compact />
                    </span>
                    <span className="doc-prog-data mono">
                      <span>{mine.length ? `${pct(meanRecall(mine, now))} recall` : "No cards"}</span>
                      <span className="faint">
                        read {read}/{d.pageCount}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="muted">
            Nothing to measure yet. <a href={href("library", "add")}>Add your first document</a>.
          </p>
        )}
      </section>
    </div>
  );
}

function Tile({ label, value, unit, sub, meter }: { label: string; value: string; unit?: string; sub: string; meter?: number }) {
  return (
    <div className="tile">
      <dt className="caps">{label}</dt>
      <dd>
        <span className="tile-value display">
          {value}
          {unit && <small className="caps"> {unit}</small>}
        </span>
        {meter !== undefined && (
          <span className="meter" aria-hidden="true">
            <i style={{ width: `${Math.min(100, meter * 100)}%` }} />
          </span>
        )}
        <span className="mono faint tile-sub">{sub}</span>
      </dd>
    </div>
  );
}

/** A chart with a title, a table view, and a shared hover readout. */
function Chart({ id, title, aside, table, children }: { id: string; title: string; aside?: string; table: ReactNode; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <figure className="chart" aria-labelledby={id}>
      <div className="between chart-head">
        <h2 id={id} className="caps">
          {title}
        </h2>
        <span className="cluster" style={{ gap: 10 }}>
          {aside && <span className="mono faint">{aside}</span>}
          <button className="link mono small" onClick={() => setAsTable((t) => !t)} aria-pressed={asTable}>
            {asTable ? "Chart" : "Table"}
          </button>
        </span>
      </div>
      {asTable ? <div className="chart-table">{table}</div> : children}
    </figure>
  );
}

function DataTable({ head, rows, empty = "No data." }: { head: string[]; rows: string[][]; empty?: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <table className="data">
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col" className="caps">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j} className="mono">{c}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Sequential, one ink: darker ground means fewer reviews. */
function Heatmap({ days }: { days: { day: number; count: number }[] }) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const max = Math.max(1, ...days.map((d) => d.count));
  const level = (n: number) => (n === 0 ? 0 : Math.min(4, 1 + Math.floor((n / max) * 3.999)));
  // Columns are weeks starting Monday; pad the first column.
  const first = new Date(days[0].day).getDay();
  const pad = (first + 6) % 7;
  const cells: ({ day: number; count: number } | null)[] = [...Array(pad).fill(null), ...days];
  const cols = Math.ceil(cells.length / 7);
  const months: { col: number; label: string }[] = [];
  for (let c = 0; c < cols; c++) {
    const cell = cells.slice(c * 7, c * 7 + 7).find(Boolean);
    if (!cell) continue;
    const m = new Date(cell.day).getMonth();
    const prev = months[months.length - 1];
    if (!prev || new Date(cells.slice(prev.col * 7, prev.col * 7 + 7).find(Boolean)!.day).getMonth() !== m) {
      months.push({ col: c, label: new Date(cell.day).toLocaleDateString(undefined, { month: "short" }) });
    }
  }
  const SZ = 12;
  const GAP = 2;

  return (
    <div className="heat-wrap" onMouseLeave={() => setTip(null)}>
      <svg className="heat" viewBox={`0 0 ${28 + cols * (SZ + GAP)} ${18 + 7 * (SZ + GAP)}`} role="img" aria-label={`Daily reviews over ${WEEKS} weeks. Busiest day: ${max} reviews. Use the Table button for exact values.`}>
        {months.map((m) => (
          <text key={m.col} x={28 + m.col * (SZ + GAP)} y={10} className="heat-month">
            {m.label}
          </text>
        ))}
        {["Mon", "Wed", "Fri"].map((d, i) => (
          <text key={d} x={0} y={18 + (i * 2) * (SZ + GAP) + SZ - 2} className="heat-month">
            {d}
          </text>
        ))}
        {cells.map((c, i) =>
          c ? (
            <rect
              key={c.day}
              x={28 + Math.floor(i / 7) * (SZ + GAP)}
              y={18 + (i % 7) * (SZ + GAP)}
              width={SZ}
              height={SZ}
              className={`heat-cell l${level(c.count)}`}
              onMouseEnter={(e) => {
                const box = (e.currentTarget.ownerSVGElement!.parentElement as HTMLElement).getBoundingClientRect();
                const r = e.currentTarget.getBoundingClientRect();
                setTip({ x: r.left - box.left + r.width / 2, y: r.top - box.top, text: `${fmtDate(c.day)} · ${c.count} review${c.count === 1 ? "" : "s"}` });
              }}
            />
          ) : null,
        )}
      </svg>
      {tip && (
        <span className="chart-tip mono" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
        </span>
      )}
      <div className="heat-key mono faint" aria-hidden="true">
        <span>Less</span>
        {[0, 1, 2, 3, 4].map((l) => (
          <i key={l} className={`heat-cell l${l}`} />
        ))}
        <span>More</span>
      </div>
    </div>
  );
}

interface BarDatum {
  key: number;
  value: number;
  label: string;
  tip: string;
  hit?: boolean;
}

/** One series, one axis. Selective labels: the largest value and today. */
function Bars({ values, goal, unit, empty }: { values: BarDatum[]; goal?: number; unit: string; empty: string }) {
  const [tip, setTip] = useState<number | null>(null);
  if (values.every((v) => v.value === 0)) return <p className="chart-empty faint">{empty}</p>;
  const max = Math.max(1, goal ?? 0, ...values.map((v) => v.value));
  const top = Math.max(...values.map((v) => v.value));
  const topIdx = values.findIndex((v) => v.value === top);
  return (
    <div className="bars-wrap" onMouseLeave={() => setTip(null)}>
      <div className="bars" role="list">
        {goal !== undefined && (
          <div className="goal-line" style={{ bottom: `${(goal / max) * 100}%` }} aria-hidden="true">
            <span className="mono">
              Goal {goal} {unit}
            </span>
          </div>
        )}
        {values.map((v, i) => (
          <div
            key={v.key}
            role="listitem"
            className="bar-slot"
            tabIndex={0}
            aria-label={v.tip}
            onMouseEnter={() => setTip(i)}
            onFocus={() => setTip(i)}
            onBlur={() => setTip(null)}
          >
            {(i === topIdx && top > 0) || tip === i ? <span className="bar-value mono">{v.value}</span> : null}
            <i className={`bar ${v.hit ? "hit" : ""} ${tip === i ? "on" : ""}`} style={{ height: `${(v.value / max) * 100}%` }} />
          </div>
        ))}
      </div>
      <div className="bar-labels mono faint" aria-hidden="true">
        {values.map((v) => (
          <span key={v.key}>{v.label}</span>
        ))}
      </div>
      <p className="chart-readout mono" aria-live="polite">
        {tip !== null ? values[tip].tip : `Hover or tab to a bar for its value`}
      </p>
    </div>
  );
}

/** Level, rank, XP to the next level, and the last 14 days of XP. */
function LevelPanel() {
  const g = useGame();
  const max = Math.max(g.goal, ...g.recent);
  const now = Date.now();
  return (
    <section className="stack" aria-labelledby="lv-h">
      <div className="level-panel">
        <span className="lv-num display" aria-hidden="true">
          {String(g.level).padStart(2, "0")}
        </span>
        <div className="stack tight">
          <h2 id="lv-h" className="title">
            Level {g.level} · {rankOf(g.level)}
          </h2>
          <div className="lv-bar" aria-hidden="true">
            <i style={{ width: `${Math.round((g.into / Math.max(1, g.span)) * 100)}%` }} />
          </div>
          <span className="mono muted">
            {g.total} XP in all · {g.span - g.into} XP to level {g.level + 1} (at {xpForLevel(g.level + 1)})
          </span>
        </div>
      </div>
      <div className="stack tight">
        <h3 className="caps rule-head">
          XP, last 14 days
          <span className="aside mono">yellow = goal met{g.streak.restUsed ? " · a rest day was forgiven" : ""}</span>
        </h3>
        <div className="xp-days" role="img" aria-label={`XP per day for the last 14 days: ${g.recent.join(", ")}. Goal ${g.goal}.`}>
          {g.recent.map((x, i) => (
            <i
              key={i}
              className={`${x >= g.goal ? "met" : ""} ${i === 13 ? "today" : ""}`}
              style={{ height: `${Math.max(3, (x / max) * 100)}%` }}
              title={`${dayKey(now - (13 - i) * 86_400_000)}: ${x} XP`}
            />
          ))}
        </div>
        <p className="muted small measure">
          Every review, quiz answer, focus block, read page, solved exercise and finished cluster earns XP. Meet the {g.goal} XP goal to keep your streak. One missed day a week is forgiven.
        </p>
      </div>
    </section>
  );
}
