import { fmtClock, leftMs, pause, start, useFocus } from "./lib/focus";
import {
  BotMessageSquare,
  CalendarRange,
  CodeXml,
  Gauge,
  Languages as LanguagesIcon,
  Layers,
  Library as LibraryIcon,
  MessageSquareText,
  Pause,
  Play,
  Plus,
  Route,
  Search,
  Settings as SettingsIcon,
  Sun,
  Timer,
  Trophy,
} from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { FxLayer, GameHud } from "./components/Game";
import { Palette } from "./components/Palette";
import { ConfirmHost, Toasts, Working } from "./components/ui";
import { useCards, useNow } from "./lib/hooks";
import { href, useRoute, type View } from "./lib/router";
import { MODELS, claudeOn, useSettings } from "./lib/settings";
import { isDue } from "./lib/srs";
import { fmtDate } from "./lib/stats";

const Today = lazy(() => import("./views/Today"));
const Library = lazy(() => import("./views/Library"));
const DocView = lazy(() => import("./views/DocView"));
const Review = lazy(() => import("./views/Review"));
const Practice = lazy(() => import("./views/Practice"));
const Ask = lazy(() => import("./views/Ask"));
const Buddy = lazy(() => import("./views/Buddy"));
const Planner = lazy(() => import("./views/Planner"));
const Focus = lazy(() => import("./views/Focus"));
const Languages = lazy(() => import("./views/Languages"));
const CodeView = lazy(() => import("./views/Code"));
const RoadmapView = lazy(() => import("./views/RoadmapView"));
const Progress = lazy(() => import("./views/Progress"));
const Settings = lazy(() => import("./views/Settings"));

const VIEWS: Record<View, ComponentType> = {
  today: Today,
  library: Library,
  doc: DocView,
  review: Review,
  practice: Practice,
  ask: Ask,
  buddy: Buddy,
  planner: Planner,
  focus: Focus,
  language: Languages,
  code: CodeView,
  roadmap: RoadmapView,
  progress: Progress,
  settings: Settings,
};

const NAV: { view: View; label: string; icon: ComponentType<{ "aria-hidden"?: boolean }> }[] = [
  { view: "today", label: "Today", icon: Sun },
  { view: "library", label: "Library", icon: LibraryIcon },
  { view: "roadmap", label: "Roadmap", icon: Route },
  { view: "review", label: "Review", icon: Layers },
  { view: "practice", label: "Practice", icon: Trophy },
  { view: "ask", label: "Ask", icon: MessageSquareText },
  { view: "buddy", label: "Buddy", icon: BotMessageSquare },
  { view: "planner", label: "Planner", icon: CalendarRange },
  { view: "language", label: "Languages", icon: LanguagesIcon },
  { view: "code", label: "Code", icon: CodeXml },
  { view: "focus", label: "Focus", icon: Timer },
  { view: "progress", label: "Progress", icon: Gauge },
];

export function App() {
  const route = useRoute();
  const settings = useSettings();
  const now = useNow(60_000);
  const cards = useCards();
  const due = cards.filter((c) => isDue(c, now)).length;
  const [palette, setPalette] = useState(false);
  const Current = VIEWS[route.view];
  const active: View = route.view === "doc" ? "library" : route.view;
  const model = MODELS.find((m) => m.id === settings.model);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPalette((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const navRef = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const check = () => setMore(nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2);
    nav.querySelector('[aria-current="page"]')?.scrollIntoView({ inline: "center", block: "nearest" });
    check();
    nav.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check);
    return () => {
      nav.removeEventListener("scroll", check);
      window.removeEventListener("resize", check);
    };
  }, [active]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route.view, route.parts[0]]);

  useEffect(() => {
    const names: Record<View, string> = {
      today: "Today",
      library: "Library",
      doc: "Document",
      review: "Review",
      practice: "Practice",
      ask: "Ask",
      buddy: "Study buddy",
      planner: "Planner",
      focus: "Focus",
      language: "Languages",
      code: "Code",
      roadmap: "Roadmap",
      progress: "Progress",
      settings: "Settings",
    };
    document.title = `${names[route.view]} · Folio`;
  }, [route.view]);

  return (
    <div className="app">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <aside className="rail" aria-label="Folio">
        <a className="brand" href={href("today")} aria-label="Folio, go to Today">
          <span className="display">FOLIO</span>
          <span className="codes" aria-hidden="true">
            <i />
            <i />
            <i />
            <i />
            <i />
          </span>
        </a>
        <ul ref={navRef} className={`nav caps ${more ? "more" : ""}`} role="list">
          {NAV.map(({ view, label, icon: Icon }) => (
            <li key={view}>
              <a href={href(view)} aria-current={active === view ? "page" : undefined}>
                <Icon aria-hidden />
                <span className="grow">{label}</span>
                {view === "review" && due > 0 && <span className="count">{due}</span>}
              </a>
            </li>
          ))}
          <li className="sep" role="presentation" />
          <li>
            <a href={href("settings")} aria-current={active === "settings" ? "page" : undefined}>
              <SettingsIcon aria-hidden />
              <span className="grow">Settings</span>
            </a>
          </li>
        </ul>
        <a className="rail-foot" href={href("settings")} title="Change the AI engine in Settings">
          <span className="caps faint">Engine</span>
          <span className="engine">
            <i className={claudeOn(settings) ? "on" : "off"} aria-hidden="true" />
            <span className="engine-name">{claudeOn(settings) ? model?.label : "Offline, on this device"}</span>
          </span>
        </a>
      </aside>

      <div className="main">
        <header className="topbar">
          <span className="date mono">{fmtDate(now, { weekday: "short", day: "numeric", month: "short", year: "numeric" }).toUpperCase()}</span>
          <button className="search-btn" onClick={() => setPalette(true)} aria-label="Search and commands (Ctrl K)">
            <Search aria-hidden="true" />
            <span className="grow">Search pages, cards, commands</span>
            <kbd>Ctrl K</kbd>
          </button>
          <span className="spacer" />
          <GameHud />
          {route.view !== "focus" && <TopTimer />}
          {route.view !== "library" && (
            <a className="btn primary small" href={href("library", "add")}>
              <Plus aria-hidden="true" />
              Add material
            </a>
          )}
        </header>
        <main id="main" className={`view ${route.view === "doc" ? "flush" : ""}`} tabIndex={-1}>
          <Suspense fallback={<Working label="Opening" />}>
            <Current key={route.view === "doc" ? route.parts[0] : route.view} />
          </Suspense>
        </main>
      </div>

      <Palette open={palette} onClose={() => setPalette(false)} />
      <Toasts />
      <FxLayer />
      <ConfirmHost />
    </div>
  );
}

/** Compact Pomodoro readout shown on every screen once a timer is in use. */
function TopTimer() {
  const f = useFocus();
  const left = leftMs(f);
  if (!f.running && left === f.lengthMs) return null;
  const label = f.phase === "focus" ? "Focus" : f.long ? "Long break" : "Break";
  return (
    <span className="top-timer mono" role="timer" aria-label={`${label}: ${fmtClock(left)} left`}>
      <span className={`phase-dot ${f.phase}`} aria-hidden="true" />
      <a href={href("focus")} className="lbl">{label}</a>
      <a href={href("focus")}>{fmtClock(left)}</a>
      <button onClick={f.running ? pause : start} aria-label={f.running ? "Pause timer" : "Resume timer"}>
        {f.running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
      </button>
    </span>
  );
}
