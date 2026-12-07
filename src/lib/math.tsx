import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo } from "react";

/*
 * Inline maths for plain study strings (key points, cards, quiz options).
 * Renders $...$, $$...$$, \(...\), \[...\] with KaTeX, and also picks up
 * undelimited maths such as x^{y-1}, u_x or tan⁻¹(y/x) so older content
 * and offline results render too.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const SUP: Record<string, string> = { "⁰": "0", "¹": "1", "²": "2", "³": "3", "⁴": "4", "⁵": "5", "⁶": "6", "⁷": "7", "⁸": "8", "⁹": "9", "⁻": "-", "⁺": "+", "ⁿ": "n" };
const SUB: Record<string, string> = { "₀": "0", "₁": "1", "₂": "2", "₃": "3", "₄": "4", "₅": "5", "₆": "6", "₇": "7", "₈": "8", "₉": "9" };
const SYM: Record<string, string> = {
  "∂": "\\partial ", "·": "\\cdot ", "×": "\\times ", "÷": "\\div ", "→": "\\to ", "←": "\\leftarrow ", "⇒": "\\Rightarrow ", "⇔": "\\Leftrightarrow ",
  "≤": "\\le ", "≥": "\\ge ", "≠": "\\ne ", "≈": "\\approx ", "±": "\\pm ", "∞": "\\infty ", "√": "\\sqrt ", "∫": "\\int ", "∑": "\\sum ", "∏": "\\prod ",
  "π": "\\pi ", "θ": "\\theta ", "α": "\\alpha ", "β": "\\beta ", "γ": "\\gamma ", "δ": "\\delta ", "Δ": "\\Delta ", "λ": "\\lambda ", "μ": "\\mu ", "σ": "\\sigma ", "ω": "\\omega ", "φ": "\\varphi ", "ε": "\\varepsilon ", "∇": "\\nabla ", "∈": "\\in ",
};
const FUNCS = ["lim", "sin", "cos", "tan", "cot", "sec", "csc", "sinh", "cosh", "tanh", "ln", "log", "exp", "max", "min", "det"];

function toLatex(s: string): string {
  let out = s
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ⁿ]+/g, (m) => `^{${[...m].map((c) => SUP[c]).join("")}}`)
    .replace(/[₀₁₂₃₄₅₆₇₈₉]+/g, (m) => `_{${[...m].map((c) => SUB[c]).join("")}}`)
    .replace(/[∂·×÷→←⇒⇔≤≥≠≈±∞√∫∑∏πθαβγδΔλμσωφε∇∈]/g, (c) => SYM[c]);
  out = out.replace(new RegExp(`(?<![\\\\a-zA-Z])(${FUNCS.join("|")})(?![a-zA-Z])`, "g"), "\\$1");
  return out;
}

function render(src: string, display: boolean): string | null {
  try {
    const html = katex.renderToString(src, { displayMode: display, throwOnError: true, output: "html", strict: "ignore" });
    return html;
  } catch {
    return null;
  }
}

/** A token is maths when it carries a script, a LaTeX command or a maths symbol. */
const MATHY = /\^|(?<!_)_(?!_)|\\[a-zA-Z]+|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻₀-₉∂∫∑∏√∇≤≥≠≈±∞]/;
const OPERATOR = /^(=|\+|-|−|<|>|≤|≥|≠|≈|·|×|\/|→|⇒)$/;
/** A short formula piece with no prose words: f(0,0)]/h, x), 2, sin. */
function joinable(p: string): boolean {
  if (!p || !/^[a-zA-Z0-9()[\]{}/+\-*,.=|'!:;]+$/.test(p)) return false;
  return (p.match(/[a-zA-Z]+/g) ?? []).every((w) => w.length === 1 || FUNCS.includes(w));
}

function autoMath(text: string): string {
  const parts = text.split(/(\s+)/);
  const isMath = parts.map((p, i) => i % 2 === 0 && p !== "" && MATHY.test(p) && !/^https?:/.test(p) && !/^[a-zA-Z]{2,}(_[a-zA-Z]{2,})+[.,;:]?$/.test(p));
  // Pull operators and short symbols between maths tokens into the group.
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < parts.length; i += 2) {
      if (isMath[i]) continue;
      const p = parts[i];
      const prev = isMath[i - 2];
      const next = isMath[i + 2];
      const nextP = parts[i + 2] ?? "";
      if (OPERATOR.test(p) && (prev || next)) isMath[i] = true;
      else if (joinable(p) && prev && (next || joinable(nextP) || OPERATOR.test(nextP) || /[.,;:)]$/.test(p))) isMath[i] = true;
      else if (joinable(p) && /^[a-zA-Z]$/.test(p) && OPERATOR.test(nextP) && next) isMath[i] = true;
    }
  }
  let html = "";
  let i = 0;
  while (i < parts.length) {
    if (i % 2 === 1 || !isMath[i]) {
      html += esc(parts[i]);
      i++;
      continue;
    }
    let j = i;
    while (j + 2 < parts.length && isMath[j + 2]) j += 2;
    let group = parts.slice(i, j + 1).join(" ");
    // Leave sentence punctuation and an unmatched closing bracket outside.
    const tail = group.match(/[.,;:!?]+$/)?.[0] ?? "";
    group = group.slice(0, group.length - tail.length);
    let close = "";
    const opens = (group.match(/\(/g) ?? []).length;
    const closes = (group.match(/\)/g) ?? []).length;
    if (closes > opens && group.endsWith(")")) {
      close = ")";
      group = group.slice(0, -1);
    }
    const out = render(toLatex(group), false);
    html += (out ?? esc(group)) + esc(close + tail);
    i = j + 1;
  }
  return html;
}

export function mathHtml(text: string): string {
  const re = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\((.+?)\\\)|\$([^\s$](?:[^$\n]*?[^\s$])?)\$/g;
  let html = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    html += autoMath(text.slice(last, m.index));
    const display = m[1] !== undefined || m[2] !== undefined;
    const src = (m[1] ?? m[2] ?? m[3] ?? m[4]).trim();
    html += render(toLatex(src), display) ?? esc(m[0]);
    last = m.index + m[0].length;
  }
  return html + autoMath(text.slice(last));
}

/** Plain text with maths rendered. */
export function Tex({ text, className }: { text: string; className?: string }) {
  const html = useMemo(() => mathHtml(text), [text]);
  return <span className={className} dangerouslySetInnerHTML={{ __html: html }} />;
}
