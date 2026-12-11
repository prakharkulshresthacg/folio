import DOMPurify from "dompurify";
import katex from "katex";
import "katex/dist/katex.min.css";
import { marked } from "marked";
import { useMemo, type MouseEvent } from "react";
import { Tex } from "./math";
import { bionicHtml, useReading } from "./reading";

marked.setOptions({ gfm: true, breaks: false });

function renderMath(src: string, display: boolean): string {
  try {
    return katex.renderToString(src, { displayMode: display, throwOnError: false, output: "html", strict: "ignore" });
  } catch {
    return `<code>${src.replace(/</g, "&lt;")}</code>`;
  }
}

/** Markdown with KaTeX maths and ⟦n⟧ citation markers, sanitised. */
export function toHtml(text: string): string {
  const math: string[] = [];
  const stash = (html: string) => `\u0000M${math.push(html) - 1}\u0000`;
  let src = text
    .replace(/\$\$([\s\S]+?)\$\$/g, (_m, m: string) => stash(renderMath(m.trim(), true)))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_m, m: string) => stash(renderMath(m.trim(), true)))
    .replace(/\\\((.+?)\\\)/g, (_m, m: string) => stash(renderMath(m.trim(), false)))
    .replace(/(^|[^\\$\w])\$([^\s$](?:[^$\n]*?[^\s$])?)\$(?![\w$])/g, (_m, pre: string, m: string) => pre + stash(renderMath(m, false)));
  src = src.replace(/⟦(\d+)⟧/g, (_m, n: string) => `<button type="button" class="cite" data-cite="${n}" aria-label="Source ${n}">${n}</button>`);
  let html = marked.parse(src, { async: false }) as string;
  html = html.replace(/\u0000M(\d+)\u0000/g, (_m, i: string) => math[Number(i)] ?? "");
  const clean = DOMPurify.sanitize(html, {
    ADD_ATTR: ["data-cite", "aria-hidden", "encoding"],
    ADD_TAGS: ["semantics", "annotation", "math", "mrow", "mi", "mo", "mn", "msup", "msub", "mfrac", "msqrt", "mtext", "mspace", "mtable", "mtr", "mtd", "mover", "munder", "mstyle", "mpadded"],
  });
  // Lessons end chunks with "In short: ..."; make that line stand out as the takeaway.
  return clean.replace(/<p>(<strong>)?In short:?/g, (m) => m.replace("<p>", '<p class="takeaway">'));
}

export function Markdown({ text, onCite, className }: { text: string; onCite?: (n: number) => void; className?: string }) {
  const { bionic } = useReading();
  const html = useMemo(() => (bionic ? bionicHtml(toHtml(text)) : toHtml(text)), [text, bionic]);
  const click = (e: MouseEvent<HTMLDivElement>) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-cite]");
    if (el && onCite) {
      e.preventDefault();
      onCite(Number(el.dataset.cite));
    }
  };
  return <div className={`prose ${className ?? ""}`} onClick={click} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Cloze text: {{term}} shown as a blank, or revealed. */
export function Cloze({ text, reveal }: { text: string; reveal: boolean }) {
  const parts = text.split(/(\{\{[^}]+\}\})/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = p.match(/^\{\{([^}]+)\}\}$/);
        if (!m) return <Tex key={i} text={p} />;
        return reveal ? (
          <mark key={i} className="cloze-on">
            {m[1]}
          </mark>
        ) : (
          <span key={i} className="cloze-off" aria-label="blank">
            {" ".repeat(Math.min(14, Math.max(4, m[1].length)))}
          </span>
        );
      })}
    </>
  );
}

export function plainText(md: string): string {
  return md
    .replace(/⟦\d+⟧/g, "")
    .replace(/[*_`#>|]/g, "")
    .replace(/\[(.*?)\]\(.*?\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}
