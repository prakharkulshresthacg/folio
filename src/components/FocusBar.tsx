import { Bold, Expand, Highlighter, Type } from "lucide-react";
import { Fragment } from "react";
import { bionicWord, setReading, useReading, type ReadPrefs } from "../lib/reading";

const TOOLS: { key: keyof ReadPrefs; label: string; hint: string; Icon: typeof Bold }[] = [
  { key: "spot", label: "Spotlight", hint: "Dim everything except the paragraph under your pointer", Icon: Highlighter },
  { key: "bionic", label: "Bold starts", hint: "Bold the start of each word so your eyes glide along the line", Icon: Bold },
  { key: "big", label: "Bigger text", hint: "Larger text with roomier, shorter lines", Icon: Type },
  { key: "zen", label: "Hide sidebar", hint: "Hide the sidebar and top bar. Esc brings them back", Icon: Expand },
];

/** Reading aids, shared by every place you read in Folio. */
export function FocusBar({ className, tools }: { className?: string; tools?: (keyof ReadPrefs)[] }) {
  const f = useReading();
  return (
    <div className={`focus-bar ${className ?? ""}`} role="group" aria-label="Reading aids">
      {TOOLS.filter((t) => !tools || tools.includes(t.key)).map(({ key, label, hint, Icon }) => (
        <button key={key} type="button" className={`focus-tool ${f[key] ? "on" : ""}`} aria-pressed={f[key]} title={hint} onClick={() => setReading({ [key]: !f[key] })}>
          <Icon aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
      {f.zen && (
        <button type="button" className="zen-exit" onClick={() => setReading({ zen: false })}>
          Show sidebar <kbd>Esc</kbd>
        </button>
      )}
    </div>
  );
}

/** Plain text with bold word starts when that aid is on. */
export function FocusText({ text }: { text: string }) {
  const { bionic } = useReading();
  if (!bionic) return <>{text}</>;
  return (
    <>
      {text.split(/(\p{L}[\p{L}\p{M}'’-]*)/u).map((part, i) => {
        if (!/^\p{L}/u.test(part)) return <Fragment key={i}>{part}</Fragment>;
        const [a, b] = bionicWord(part);
        return (
          <Fragment key={i}>
            <b className="bx">{a}</b>
            {b}
          </Fragment>
        );
      })}
    </>
  );
}
