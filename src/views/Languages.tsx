import { useLiveQuery } from "dexie-react-hooks";
import { FocusBar } from "../components/FocusBar";
import { ArrowLeft, BookmarkPlus, Check, Pause, Play, RotateCw, Sparkles, Square, Trash2, Volume2 } from "lucide-react";
import { Fragment, useEffect, useState, useSyncExternalStore } from "react";
import { Note, Working, confirmAction, toast } from "../components/ui";
import { addCards } from "../lib/cards";
import { db, type LangSentence, type LangText, type LangWord } from "../lib/db";
import {
  FORMS,
  LANGS,
  LENGTHS,
  LEVELS,
  LEVEL_NOTE,
  createText,
  ensureSample,
  isRtl,
  jobStatus,
  langName,
  markStale,
  onJobStatus,
  run,
  segment,
  stop,
  translatedShare,
  trTokens,
  ttsCode,
  wordCount,
} from "../lib/lang";
import { go, href, useRoute } from "../lib/router";
import { claudeOn, useSettings } from "../lib/settings";

let booted = false;

export default function Languages() {
  const route = useRoute();
  useEffect(() => {
    if (booted) return;
    booted = true;
    void markStale().then(ensureSample);
  }, []);
  const id = route.parts[0];
  return id ? <Reader id={id} /> : <Hub />;
}

function useJobStatus(id: string) {
  return useSyncExternalStore(onJobStatus, () => jobStatus(id));
}

/* ------------------------------------------------------------------ */
/* Hub                                                                 */
/* ------------------------------------------------------------------ */

const PREFS = "folio.lang.v1";
function loadPrefs() {
  try {
    return { lang: "es", native: "en", form: "Fable", level: "A2", target: 300, ...(JSON.parse(localStorage.getItem(PREFS) ?? "{}") as object) };
  } catch {
    return { lang: "es", native: "en", form: "Fable", level: "A2", target: 300 };
  }
}

function Hub() {
  const settings = useSettings();
  const on = claudeOn(settings);
  const texts = useLiveQuery(() => db.texts.orderBy("createdAt").reverse().toArray(), []) ?? [];
  const [p, setP] = useState(loadPrefs);
  const [topic, setTopic] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => localStorage.setItem(PREFS, JSON.stringify(p)), [p]);

  const make = async () => {
    setBusy(true);
    try {
      const id = await createText({ ...p, topic });
      go("language", id);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not start.", { kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  const minutes = Math.max(1, Math.round(p.target / 130));

  return (
    <div className="stack loose">
      <header className="view-head">
        <div className="stack tight">
          <h1 className="title">Languages</h1>
          <p className="muted measure">Read original fables, sagas, sonnets and essays written at your level, with the translation beside them. Point at any word to see exactly which words translate it.</p>
        </div>
      </header>

      <section className="lang-new" aria-labelledby="ln-h">
        <h2 id="ln-h" className="caps rule-head">
          New text
        </h2>
        <div className="lang-form">
          <label className="field">
            <span className="caps faint">I'm learning</span>
            <select className="select" value={p.lang} onChange={(e) => setP({ ...p, lang: e.target.value })}>
              {LANGS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="caps faint">Translate into</span>
            <select className="select" value={p.native} onChange={(e) => setP({ ...p, native: e.target.value })}>
              {LANGS.filter((l) => l.code !== "la").map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <div className="field lang-wide">
            <span className="caps faint">Form</span>
            <div className="seg wrap" role="group" aria-label="Form">
              {FORMS.map((f) => (
                <button key={f} aria-pressed={p.form === f} onClick={() => setP({ ...p, form: f })}>
                  {f}
                </button>
              ))}
            </div>
          </div>
          <div className="field lang-wide">
            <span className="caps faint">Level</span>
            <div className="seg wrap" role="group" aria-label="Level">
              {LEVELS.map((l) => (
                <button key={l} aria-pressed={p.level === l} onClick={() => setP({ ...p, level: l })} title={LEVEL_NOTE[l]}>
                  {l} <span className="faint">{LEVEL_NOTE[l]}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="field lang-wide">
            <span className="caps faint">
              Length <span className="mono">{p.target.toLocaleString()} words · about {minutes} min reading</span>
            </span>
            <input
              type="range"
              className="range"
              min={100}
              max={5000}
              step={50}
              value={p.target}
              onChange={(e) => setP({ ...p, target: Number(e.target.value) })}
              aria-label="Length in words"
            />
            <div className="cluster" style={{ gap: 6 }}>
              {LENGTHS.map((n) => (
                <button key={n} className={`btn small ${p.target === n ? "on" : "ghost"}`} onClick={() => setP({ ...p, target: n })}>
                  {n.toLocaleString()}
                </button>
              ))}
            </div>
          </div>
          <label className="field lang-wide">
            <span className="caps faint">Subject (optional)</span>
            <input className="input" value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="e.g. a lighthouse keeper's last winter, Norse voyage, the ethics of memory" />
          </label>
        </div>
        {p.lang === p.native && <Note kind="warn">Pick two different languages.</Note>}
        {!on && (
          <Note>
            Writing new texts needs Claude. Add your API key in <a href={href("settings")}>Settings</a>. The sample fable below works without one.
          </Note>
        )}
        <div className="cluster">
          <button className="btn primary" onClick={make} disabled={!on || busy || p.lang === p.native}>
            <Sparkles aria-hidden="true" />
            Write it
          </button>
          <span className="faint small">
            Long texts take a few minutes to translate word by word. You can start reading as soon as the first paragraphs are done.
          </span>
        </div>
      </section>

      <section className="stack tight" aria-labelledby="lt-h">
        <h2 id="lt-h" className="caps rule-head">
          Your texts <span className="aside mono">{texts.length}</span>
        </h2>
        {texts.length === 0 ? (
          <p className="faint">Nothing here yet.</p>
        ) : (
          <ol className="rows">
            {texts.map((t) => (
              <TextRow key={t.id} t={t} />
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

function TextRow({ t }: { t: LangText }) {
  const status = useJobStatus(t.id);
  const share = translatedShare(t);
  const state =
    t.status === "ready" ? `${wordCount(t).toLocaleString()} words` : status ?? (t.status === "error" ? "Stopped" : t.status === "writing" ? "Writing…" : `Translating… ${Math.round(share * 100)}%`);
  return (
    <li className="lang-row">
      <a className="lang-row-main" href={href("language", t.id)}>
        <span className="mono faint">{t.lang.toUpperCase()}</span>
        <span className="lang-row-title" lang={t.lang}>
          {t.title}
        </span>
        <span className="faint small">
          {t.form} · {t.level}
          {t.sample ? " · sample" : ""}
        </span>
        <span className="mono faint small">{state}</span>
      </a>
      <button
        className="icon-btn"
        aria-label={`Delete ${t.title}`}
        onClick={async () => {
          if (!(await confirmAction("Delete this text?", `“${t.title}” and its translation will be removed. Saved flashcards stay.`))) return;
          stop(t.id);
          await db.texts.delete(t.id);
        }}
      >
        <Trash2 aria-hidden="true" />
      </button>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Reader                                                              */
/* ------------------------------------------------------------------ */

type Mode = "split" | "interlinear" | "original";
interface Pick {
  pi: number;
  si: number;
  /** Source word, or translation word when side is "tr". */
  i: number;
  side: "src" | "tr";
}

const MODE_KEY = "folio.lang.mode";

function Reader({ id }: { id: string }) {
  const text = useLiveQuery(() => db.texts.get(id).then((t) => t ?? null), [id]);
  const status = useJobStatus(id);
  const settings = useSettings();
  const [mode, setModeState] = useState<Mode>(() => (localStorage.getItem(MODE_KEY) as Mode) || "split");
  const [hover, setHover] = useState<Pick | null>(null);
  const [pinned, setPinned] = useState<Pick | null>(null);
  const [speaking, setSpeaking] = useState<number | null>(null);
  const setMode = (m: Mode) => {
    setModeState(m);
    localStorage.setItem(MODE_KEY, m);
  };

  useEffect(() => {
    if (text) document.title = `${text.title} · Folio`;
    if (text && !text.openedAt) void db.texts.update(id, { openedAt: Date.now() });
  }, [text?.title]);
  useEffect(() => () => speechSynthesis?.cancel(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setPinned(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (text === undefined) return <Working label="Opening" />;
  if (text === null)
    return (
      <div className="stack">
        <p>This text is gone.</p>
        <a className="btn" href={href("language")}>
          Back to Languages
        </a>
      </div>
    );

  const active = hover ?? pinned;
  const rtl = isRtl(text.lang);
  const nativeRtl = isRtl(text.native);
  const working = text.status === "writing" || text.status === "translating";
  const lemma = (w: LangWord) => (w.l || w.w).toLowerCase();

  const speakFrom = (start: number) => {
    if (!("speechSynthesis" in window)) return toast("This browser cannot read aloud.");
    speechSynthesis.cancel();
    const code = ttsCode(text.lang);
    const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-").toLowerCase().startsWith(code.slice(0, 2).toLowerCase()));
    if (!voice) toast(`No ${langName(text.lang)} voice is installed on this device, so the default voice is used.`);
    const next = (pi: number) => {
      if (pi >= text.paras.length) return setSpeaking(null);
      setSpeaking(pi);
      document.getElementById(`lp-${pi}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
      const u = new SpeechSynthesisUtterance(text.paras[pi].src);
      u.lang = code;
      if (voice) u.voice = voice;
      u.rate = settings.speechRate * 0.9;
      u.onend = () => next(pi + 1);
      u.onerror = () => setSpeaking(null);
      speechSynthesis.speak(u);
    };
    next(start);
  };
  const stopSpeak = () => {
    speechSynthesis.cancel();
    setSpeaking(null);
  };
  const sayWord = (w: string) => {
    if (!("speechSynthesis" in window)) return;
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(w);
    u.lang = ttsCode(text.lang);
    const voice = speechSynthesis.getVoices().find((v) => v.lang.replace("_", "-").toLowerCase().startsWith(u.lang.slice(0, 2).toLowerCase()));
    if (voice) u.voice = voice;
    u.rate = 0.8;
    speechSynthesis.speak(u);
  };

  const saveWord = async (w: LangWord, s: LangSentence) => {
    const key = lemma(w);
    const front = w.l && w.l.toLowerCase() !== w.w.toLowerCase() ? `${w.l}  (${w.w})` : w.w;
    const back = `${w.g}${w.r ? ` · ${w.r}` : ""}\n\n“${s.src.replace(/\s+/g, " ")}”\n${s.tr}`;
    await addCards(undefined, [{ kind: "basic", front: `${front} · ${langName(text.lang)}`, back }], "manual");
    await db.texts.update(id, { saved: [...new Set([...text.saved, key])] });
    toast(`Saved “${w.l || w.w}” as a flashcard.`);
  };

  /** Which words light up for the current pick. */
  const lit = (pi: number, si: number, s: LangSentence) => {
    const src = new Set<number>();
    const tr = new Set<number>();
    if (!active || active.pi !== pi || active.si !== si) return { src, tr };
    if (active.side === "src") {
      src.add(active.i);
      s.words[active.i]?.t.forEach((n) => tr.add(n));
    } else {
      tr.add(active.i);
      s.words.forEach((w, wi) => w.t.includes(active.i) && src.add(wi));
    }
    return { src, tr };
  };

  const pickWord = active && active.side === "src" ? text.paras[active.pi]?.sentences?.[active.si]?.words[active.i] : undefined;
  const pickSentence = active ? text.paras[active.pi]?.sentences?.[active.si] : undefined;
  const pinnedWord = pinned && pinned.side === "src" ? text.paras[pinned.pi]?.sentences?.[pinned.si]?.words[pinned.i] : undefined;
  const pinnedSentence = pinned ? text.paras[pinned.pi]?.sentences?.[pinned.si] : undefined;
  const card = pinnedWord ?? pickWord;
  const cardSentence = pinnedWord ? pinnedSentence : pickSentence;

  return (
    <div className={`lang-reader mode-${mode}`}>
      <header className="lang-head">
        <a className="icon-btn" href={href("language")} aria-label="Back to Languages">
          <ArrowLeft aria-hidden="true" />
        </a>
        <div className="stack tight grow">
          <p className="mono faint small">
            {langName(text.lang).toUpperCase()} → {langName(text.native).toUpperCase()} · {text.form} · {text.level} · {wordCount(text).toLocaleString()} words
          </p>
          <h1 className="title lang-title" lang={text.lang} dir={rtl ? "rtl" : undefined}>
            {text.title}
          </h1>
        </div>
        <div className="cluster lang-tools">
          <FocusBar tools={["spot", "big", "zen"]} className="compact" />
          <div className="seg" role="group" aria-label="Layout">
            {(
              [
                ["split", "Split"],
                ["interlinear", "Word under word"],
                ["original", "Original only"],
              ] as [Mode, string][]
            ).map(([m, label]) => (
              <button key={m} aria-pressed={mode === m} onClick={() => setMode(m)}>
                {label}
              </button>
            ))}
          </div>
          {speaking === null ? (
            <button className="btn" onClick={() => speakFrom(pinned?.pi ?? 0)} disabled={!text.paras.length}>
              <Play aria-hidden="true" />
              Listen
            </button>
          ) : (
            <button className="btn" onClick={stopSpeak}>
              <Pause aria-hidden="true" />
              Stop
            </button>
          )}
        </div>
      </header>

      {working && (
        <div className="lang-progress cluster">
          <span className="mono small">{status ?? (text.status === "writing" ? "Writing…" : "Translating…")}</span>
          <div className="meter grow" aria-hidden="true">
            <i style={{ width: `${text.status === "writing" ? 4 : Math.max(4, translatedShare(text) * 100)}%` }} />
          </div>
          <button className="btn small ghost" onClick={() => stop(id)}>
            <Square aria-hidden="true" />
            Stop
          </button>
        </div>
      )}
      {text.status === "error" && (
        <div className="cluster">
          <Note kind="warn">{text.error ?? "Stopped."}</Note>
          <button className="btn small" onClick={() => (claudeOn() ? void run(id) : toast("Add your Claude API key in Settings to continue."))}>
            <RotateCw aria-hidden="true" />
            Continue
          </button>
        </div>
      )}

      {text.status === "writing" && !text.paras.length ? (
        <Working label="Writing your text" status={status} />
      ) : (
        <div className="lang-body" onMouseLeave={() => setHover(null)}>
          {mode === "split" && (
            <div className="lang-cols-head" aria-hidden="true">
              <span className="caps faint">{langName(text.lang)}</span>
              <span className="caps faint">{langName(text.native)}</span>
            </div>
          )}
          {text.paras.map((para, pi) => (
            <div key={pi} id={`lp-${pi}`} className={`lang-para ${para.heading ? "heading" : ""} ${speaking === pi ? "speaking" : ""}`}>
              <div className="lang-src" lang={text.lang} dir={rtl ? "rtl" : undefined}>
                {para.sentences ? (
                  para.sentences.map((s, si) => {
                    const l = lit(pi, si, s);
                    return (
                      <Fragment key={si}>
                        <span className={`lang-sent ${active && active.pi === pi && active.si === si ? "on" : ""}`}>
                          {segment(s).map((seg, k) => {
                            if (seg.wi === undefined) return <span key={k}>{seg.text}</span>;
                            const w = s.words[seg.wi];
                            const saved = text.saved.includes(lemma(w));
                            const isPinned = pinned && pinned.pi === pi && pinned.si === si && pinned.side === "src" && pinned.i === seg.wi;
                            const cls = `lw ${l.src.has(seg.wi) ? "lit" : ""} ${isPinned ? "pinned" : ""} ${saved ? "saved" : ""} p-${w.p}`;
                            const pick: Pick = { pi, si, i: seg.wi, side: "src" };
                            const handlers = {
                              onMouseEnter: () => setHover(pick),
                              onFocus: () => setHover(pick),
                              onBlur: () => setHover(null),
                              onClick: () => setPinned(isPinned ? null : pick),
                            };
                            return mode === "interlinear" ? (
                              <button key={k} type="button" className={`${cls} il`} {...handlers}>
                                <span className="il-w">{seg.text}</span>
                                {w.r && <span className="il-r">{w.r}</span>}
                                <span className="il-g" lang={text.native}>
                                  {w.g}
                                </span>
                              </button>
                            ) : (
                              <span
                                key={k}
                                role="button"
                                tabIndex={0}
                                className={cls}
                                {...handlers}
                                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), handlers.onClick())}
                                aria-label={`${seg.text}: ${w.g}`}
                              >
                                {seg.text}
                              </span>
                            );
                          })}
                        </span>{" "}
                      </Fragment>
                    );
                  })
                ) : (
                  <span className="lang-pending">
                    {para.src}
                    {working && <span className="mono faint small"> · translating</span>}
                  </span>
                )}
              </div>
              {mode === "split" && (
                <div className="lang-tr" lang={text.native} dir={nativeRtl ? "rtl" : undefined}>
                  {para.sentences ? (
                    para.sentences.map((s, si) => {
                      const l = lit(pi, si, s);
                      return (
                        <Fragment key={si}>
                          <span className={`lang-sent ${active && active.pi === pi && active.si === si ? "on" : ""}`}>
                            {trTokens(s.tr).map((tok, k) =>
                              tok.ti === undefined ? (
                                <span key={k}>{tok.text}</span>
                              ) : (
                                <span
                                  key={k}
                                  className={`tw ${l.tr.has(tok.ti) ? "lit" : ""}`}
                                  onMouseEnter={() => setHover({ pi, si, i: tok.ti!, side: "tr" })}
                                >
                                  {tok.text}
                                </span>
                              ),
                            )}
                          </span>{" "}
                        </Fragment>
                      );
                    })
                  ) : (
                    <span className="faint">{working ? "Translating…" : "Not translated yet."}</span>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <aside className={`lang-card ${card ? "" : "empty"}`} aria-live="polite">
        {card && cardSentence ? (
          <>
            <div className="lang-card-word">
              <span className="lang-card-w" lang={text.lang}>
                {card.w}
              </span>
              {card.r && <span className="mono faint">{card.r}</span>}
              <span className="lang-card-g">{card.g}</span>
            </div>
            <p className="mono faint small">
              {card.p}
              {card.l && card.l.toLowerCase() !== card.w.toLowerCase() ? ` · from ${card.l}` : ""}
            </p>
            {mode !== "split" && <p className="small lang-card-tr">{cardSentence.tr}</p>}
            <div className="cluster" style={{ gap: 6 }}>
              <button className="btn small" onClick={() => sayWord(card.w)}>
                <Volume2 aria-hidden="true" />
                Say it
              </button>
              {text.saved.includes(lemma(card)) ? (
                <span className="btn small ghost" aria-disabled="true">
                  <Check aria-hidden="true" />
                  Saved
                </span>
              ) : (
                <button className="btn small" onClick={() => saveWord(card, cardSentence)}>
                  <BookmarkPlus aria-hidden="true" />
                  Save as flashcard
                </button>
              )}
              {pinned && (
                <button className="btn small ghost" onClick={() => setPinned(null)}>
                  Unpin
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="faint small">Point at a word to see its meaning. Click to pin it. Saved words are underlined and go to Review.</p>
        )}
      </aside>
    </div>
  );
}
