import { cpp } from "@codemirror/lang-cpp";
import { go } from "@codemirror/lang-go";
import { java } from "@codemirror/lang-java";
import { javascript } from "@codemirror/lang-javascript";
import { php } from "@codemirror/lang-php";
import { python } from "@codemirror/lang-python";
import { rust } from "@codemirror/lang-rust";
import { sql } from "@codemirror/lang-sql";
import { HighlightStyle, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { EditorView, basicSetup } from "codemirror";
import { useEffect, useRef } from "react";
import type { CodeLang } from "../lib/code/run";

const modes: Record<CodeLang["mode"], () => Extension> = {
  python: () => python(),
  javascript: () => javascript(),
  typescript: () => javascript({ typescript: true }),
  sql: () => sql(),
  java: () => java(),
  cpp: () => cpp(),
  rust: () => rust(),
  go: () => go(),
  php: () => php({ plain: true }),
  plain: () => [],
};

/* Colours come from the theme tokens, so the editor follows matte and white. */
const theme = EditorView.theme({
  "&": { height: "100%", fontSize: "14px", background: "var(--ground-sunk)", color: "var(--ink)" },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--ink)", padding: "12px 0" },
  ".cm-gutters": { background: "var(--ground-sunk)", color: "var(--ink-3)", border: "none", borderRight: "1px solid var(--rule)" },
  ".cm-activeLine": { background: "color-mix(in srgb, var(--ink) 5%, transparent)" },
  ".cm-activeLineGutter": { background: "transparent", color: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  "&.cm-focused .cm-cursor": { borderLeftColor: "var(--ink)" },
  ".cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection": { background: "var(--selection) !important" },
  ".cm-matchingBracket": { background: "color-mix(in srgb, var(--code-yellow) 35%, transparent)", outline: "none" },
  ".cm-tooltip": { background: "var(--ground)", border: "1px solid var(--rule-2)" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { background: "var(--ink)", color: "var(--ground)" },
  ".cm-foldPlaceholder": { background: "transparent", border: "1px solid var(--rule-2)", color: "var(--ink-2)" },
});

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.modifier, t.definitionKeyword], color: "var(--ink-red)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--ink-green)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--ink-blue)" },
  { tag: [t.comment, t.lineComment, t.blockComment], color: "var(--ink-3)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: "var(--ink-yellow)" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--ink-blue)" },
  { tag: [t.propertyName, t.attributeName], color: "var(--ink)" },
  { tag: t.invalid, color: "var(--ink-red)", textDecoration: "underline wavy" },
]);

export function CodeEditor({
  lang,
  value,
  onChange,
  onRun,
  label,
}: {
  lang: CodeLang;
  value: string;
  onChange: (v: string) => void;
  onRun: () => void;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const cb = useRef({ onChange, onRun });
  cb.current = { onChange, onRun };

  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({
        doc: value,
        extensions: [
          keymap.of([
            { key: "Mod-Enter", run: () => (cb.current.onRun(), true) },
            { key: "Shift-Enter", run: () => (cb.current.onRun(), true) },
          ]),
          basicSetup,
          indentUnit.of(lang.mode === "go" ? "\t" : "    "),
          EditorState.tabSize.of(4),
          modes[lang.mode](),
          theme,
          syntaxHighlighting(highlight),
          EditorView.contentAttributes.of({ "aria-label": label }),
          EditorView.updateListener.of((u) => u.docChanged && cb.current.onChange(u.state.doc.toString())),
        ],
      }),
    });
    view.current = v;
    return () => v.destroy();
  }, [lang.mode]);

  // Outside changes (reset, show solution) replace the document.
  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
  }, [value]);

  return <div className="code-editor" ref={host} />;
}
