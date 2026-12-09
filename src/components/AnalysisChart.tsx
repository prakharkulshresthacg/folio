import { CircleAlert, CircleCheck, CircleX } from "lucide-react";
import { useState } from "react";
import type { Band, TopicScore } from "../lib/engine/buddy";

/**
 * Test results by topic. Form: score per topic is a magnitude across
 * categories, so a horizontal bar chart sorted weakest first; the band of each
 * topic is a status, so it is coloured with the reserved status inks and always
 * carries an icon and a label. A small donut gives the part-to-whole of the
 * three bands (three segments, legend with counts).
 */

const BAND: Record<Band, { label: string; color: string; Icon: typeof CircleCheck }> = {
  strong: { label: "Strong", color: "var(--code-green)", Icon: CircleCheck },
  shaky: { label: "Shaky", color: "var(--code-yellow)", Icon: CircleAlert },
  weak: { label: "Weak", color: "var(--code-red)", Icon: CircleX },
};
const ORDER: Band[] = ["weak", "shaky", "strong"];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const pts = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));

export function AnalysisChart({ title, topics }: { title: string; topics: TopicScore[] }) {
  const [hover, setHover] = useState<string | null>(null);
  const [table, setTable] = useState(false);
  const counts = ORDER.map((b) => ({ band: b, n: topics.filter((t) => t.band === b).length }));
  const total = topics.length || 1;
  const overall = topics.reduce((s, t) => s + t.points, 0) / Math.max(1, topics.reduce((s, t) => s + t.total, 0));

  return (
    <figure className="an-chart">
      <figcaption className="between">
        <span>
          <span className="caps faint small">Strengths and weaknesses</span>
          <span className="an-title">{title}</span>
        </span>
        <span className="cluster" style={{ gap: 10 }}>
          <span className="an-overall mono">{pct(overall)}</span>
          <button className="btn small ghost" onClick={() => setTable((t) => !t)} aria-pressed={table}>
            {table ? "Show chart" : "Show table"}
          </button>
        </span>
      </figcaption>

      {table ? (
        <table className="an-table">
          <thead>
            <tr>
              <th scope="col">Topic</th>
              <th scope="col">Points</th>
              <th scope="col">Score</th>
              <th scope="col">Band</th>
              <th scope="col">Note</th>
            </tr>
          </thead>
          <tbody>
            {topics.map((t) => (
              <tr key={t.topic}>
                <th scope="row">{t.topic}</th>
                <td className="mono">
                  {pts(t.points)}/{t.total}
                </td>
                <td className="mono">{pct(t.score)}</td>
                <td>{BAND[t.band].label}</td>
                <td className="muted">{t.note ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="an-body">
          <ul className="an-bars" aria-label="Score by topic, weakest first">
            {topics.map((t) => {
              const B = BAND[t.band];
              const on = hover === t.topic;
              return (
                <li
                  key={t.topic}
                  className={`an-row ${hover && !on ? "dim" : ""}`}
                  onMouseEnter={() => setHover(t.topic)}
                  onMouseLeave={() => setHover(null)}
                  onFocus={() => setHover(t.topic)}
                  onBlur={() => setHover(null)}
                  tabIndex={0}
                  aria-label={`${t.topic}: ${pct(t.score)}, ${pts(t.points)} of ${t.total} points, ${B.label}${t.note ? `. ${t.note}` : ""}`}
                >
                  <span className="an-topic">{t.topic}</span>
                  <span className="an-track" aria-hidden="true">
                    <span className="an-bar" style={{ width: `${Math.max(1.5, t.score * 100)}%`, background: B.color }} />
                    <span className="an-tick" style={{ left: "50%" }} />
                    <span className="an-tick" style={{ left: "75%" }} />
                  </span>
                  <span className="an-val mono">{pct(t.score)}</span>
                  <span className="an-band">
                    <B.Icon aria-hidden="true" style={{ color: B.color }} />
                    <span className="an-band-text">{B.label}</span>
                  </span>
                  {on && (
                    <span className="an-tip" role="tooltip">
                      <b>{t.topic}</b>
                      <span className="mono">
                        {pts(t.points)}/{t.total} points · {pct(t.score)}
                      </span>
                      {t.note && <span>{t.note}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <Donut counts={counts} total={total} hover={hover} topics={topics} />
        </div>
      )}
      <p className="mono small faint an-key">Bands: weak under 50% · shaky 50–74% · strong 75% and up</p>
    </figure>
  );
}

function Donut({ counts, total, hover, topics }: { counts: { band: Band; n: number }[]; total: number; hover: string | null; topics: TopicScore[] }) {
  const [over, setOver] = useState<Band | null>(null);
  const hovered = hover ? topics.find((t) => t.topic === hover)?.band : null;
  const active = over ?? hovered ?? null;
  const R = 42;
  const W = 14;
  const C = 2 * Math.PI * R;
  const gap = counts.filter((c) => c.n).length > 1 ? 2.5 : 0; // surface gap between segments
  let at = 0;
  return (
    <div className="an-donut">
      <svg viewBox="0 0 110 110" role="img" aria-label={counts.map((c) => `${c.n} ${BAND[c.band].label.toLowerCase()}`).join(", ")}>
        <circle cx={55} cy={55} r={R} fill="none" stroke="var(--rule)" strokeWidth={W} />
        {counts.map((c) => {
          if (!c.n) return null;
          const len = (c.n / total) * C;
          const seg = (
            <circle
              key={c.band}
              cx={55}
              cy={55}
              r={R}
              fill="none"
              stroke={BAND[c.band].color}
              strokeWidth={active === c.band ? W + 3 : W}
              strokeDasharray={`${Math.max(0.1, len - gap)} ${C}`}
              strokeDashoffset={-at}
              transform="rotate(-90 55 55)"
              opacity={active && active !== c.band ? 0.35 : 1}
              onMouseEnter={() => setOver(c.band)}
              onMouseLeave={() => setOver(null)}
              style={{ transition: "stroke-width 120ms, opacity 120ms" }}
            />
          );
          at += len;
          return seg;
        })}
        <text x={55} y={52} textAnchor="middle" className="an-donut-n">
          {active ? counts.find((c) => c.band === active)?.n : total}
        </text>
        <text x={55} y={67} textAnchor="middle" className="an-donut-l">
          {active ? BAND[active].label.toLowerCase() : `topic${total === 1 ? "" : "s"}`}
        </text>
      </svg>
      <ul className="an-legend">
        {counts.map((c) => {
          const B = BAND[c.band];
          return (
            <li key={c.band} onMouseEnter={() => setOver(c.band)} onMouseLeave={() => setOver(null)} className={active && active !== c.band ? "dim" : ""}>
              <B.Icon aria-hidden="true" style={{ color: B.color }} />
              <span>{B.label}</span>
              <span className="mono">{c.n}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
