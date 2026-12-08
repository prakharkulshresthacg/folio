import { Flame, Volume2, VolumeX } from "lucide-react";
import { useEffect, useState } from "react";
import { onFx, rankOf, useGame, type Float, type Stamp } from "../lib/game";
import { href } from "../lib/router";
import { setSettings, useSettings } from "../lib/settings";

/** Top-bar meter: streak, today's goal in five blocks, level and its XP bar. */
export function GameHud() {
  const g = useGame();
  const settings = useSettings();
  const filled = Math.min(5, Math.floor((g.todayXp / Math.max(1, g.goal)) * 5));
  const met = g.todayXp >= g.goal;
  const levelPct = Math.round((g.into / Math.max(1, g.span)) * 100);
  const streakLabel = g.streak.days
    ? `${g.streak.days}-day streak${g.streak.today ? "" : ", meet today's goal to keep it"}`
    : "No streak yet";

  return (
    <div className="hud">
      <a className={`hud-streak ${g.streak.today ? "lit" : g.streak.days ? "warm" : ""}`} href={href("progress")} aria-label={streakLabel} title={streakLabel}>
        <Flame aria-hidden="true" />
        <span className="mono">{g.streak.days}</span>
      </a>
      <a
        className={`hud-goal ${met ? "met" : ""}`}
        href={href("progress")}
        data-xp-anchor
        aria-label={`Today ${g.todayXp} of ${g.goal} XP${met ? ", goal met" : ""}`}
        title={met ? "Today's goal met" : `${g.goal - g.todayXp} XP to today's goal`}
      >
        <span className="hud-blocks" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => (
            <i key={i} className={i < filled ? "on" : ""} />
          ))}
        </span>
        <span className="mono">
          {g.todayXp}/{g.goal}
        </span>
      </a>
      <a className="hud-level" href={href("progress")} aria-label={`Level ${g.level}, ${rankOf(g.level)}, ${g.into} of ${g.span} XP to the next level`} title={`${rankOf(g.level)} · ${g.span - g.into} XP to level ${g.level + 1}`}>
        <span className="caps">LV</span>
        <span className="mono">{String(g.level).padStart(2, "0")}</span>
        <span className="hud-bar" aria-hidden="true">
          <i style={{ width: `${levelPct}%` }} />
        </span>
      </a>
      <button
        className="icon-btn hud-sound"
        onClick={() => setSettings({ sound: !settings.sound })}
        aria-label={settings.sound ? "Mute sounds" : "Turn sounds on"}
        aria-pressed={!settings.sound}
        title={settings.sound ? "Sounds on" : "Sounds off"}
      >
        {settings.sound ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
      </button>
    </div>
  );
}

/** Floating "+n" numbers and the stamp that marks a level, goal or streak. */
export function FxLayer() {
  const [floats, setFloats] = useState<Float[]>([]);
  const [stamp, setStamp] = useState<Stamp | null>(null);

  useEffect(
    () =>
      onFx((e) => {
        if (e.float) {
          const f = e.float;
          setFloats((fs) => [...fs.slice(-6), f]);
          window.setTimeout(() => setFloats((fs) => fs.filter((x) => x.id !== f.id)), 1000);
        }
        if (e.stamp) setStamp(e.stamp);
      }),
    [],
  );

  useEffect(() => {
    if (!stamp) return;
    const t = window.setTimeout(() => setStamp(null), 2600);
    return () => window.clearTimeout(t);
  }, [stamp]);

  return (
    <>
      <div className="fx-floats" aria-hidden="true">
        {floats.map((f) => (
          <span key={f.id} className={`fx-float mono ${f.tone}`} style={{ left: f.x, top: f.y }}>
            {f.text}
          </span>
        ))}
      </div>
      <div className="fx-stamp-host" role="status" aria-live="polite">
        {stamp && (
          <button key={stamp.id} className={`fx-stamp ${stamp.kind}`} onClick={() => setStamp(null)} aria-label={`${stamp.big}. ${stamp.line} Dismiss.`}>
            <span className="fx-stamp-block" aria-hidden="true" />
            <span className="fx-stamp-big display">{stamp.big}</span>
            <span className="fx-stamp-line mono">{stamp.line}</span>
          </button>
        )}
      </div>
    </>
  );
}
