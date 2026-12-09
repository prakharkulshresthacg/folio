/*
 * Runs student code in the browser.
 * - JavaScript and TypeScript: a Web Worker, killed after a time limit.
 * - Python: Pyodide (CPython compiled to WebAssembly) in a Web Worker,
 *   downloaded from the jsDelivr CDN the first time it is used.
 * - SQL: SQLite (sql.js) on the page.
 * - Everything else: Claude traces the program and says what it would print.
 */
import initSqlJs, { type Database, type QueryExecResult, type SqlJsStatic } from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm.wasm?url";
import { transform } from "sucrase";
import * as claude from "../engine/claude";
import type { CodeCheck } from "../engine/claude";

export type LineKind = "out" | "err" | "info" | "ok" | "fail" | "cmd";
export interface Line {
  kind: LineKind;
  text: string;
}
export interface TestResult {
  name: string;
  passed: boolean;
  note?: string;
}
export interface RunOpts {
  tests?: { name: string; code: string }[];
  stdin?: string;
  setup?: string;
  solution?: string;
  /** Typescript source: strip types first. */
  ts?: boolean;
}
export interface RunResult {
  ok: boolean;
  tests: TestResult[];
}
type Out = (l: Line) => void;

export interface CodeLang {
  id: string;
  name: string;
  check: CodeCheck;
  /** For the editor's syntax highlighting. */
  mode: "python" | "javascript" | "typescript" | "sql" | "java" | "cpp" | "rust" | "go" | "php" | "plain";
}

export const CODE_LANGS: CodeLang[] = [
  { id: "python", name: "Python", check: "py", mode: "python" },
  { id: "javascript", name: "JavaScript", check: "js", mode: "javascript" },
  { id: "typescript", name: "TypeScript", check: "js", mode: "typescript" },
  { id: "sql", name: "SQL", check: "sql", mode: "sql" },
  { id: "java", name: "Java", check: "ai", mode: "java" },
  { id: "c", name: "C", check: "ai", mode: "cpp" },
  { id: "cpp", name: "C++", check: "ai", mode: "cpp" },
  { id: "csharp", name: "C#", check: "ai", mode: "java" },
  { id: "go", name: "Go", check: "ai", mode: "go" },
  { id: "rust", name: "Rust", check: "ai", mode: "rust" },
  { id: "kotlin", name: "Kotlin", check: "ai", mode: "java" },
  { id: "swift", name: "Swift", check: "ai", mode: "plain" },
  { id: "php", name: "PHP", check: "ai", mode: "php" },
  { id: "ruby", name: "Ruby", check: "ai", mode: "plain" },
  { id: "bash", name: "Bash", check: "ai", mode: "plain" },
  { id: "r", name: "R", check: "ai", mode: "plain" },
  { id: "dart", name: "Dart", check: "ai", mode: "java" },
  { id: "scala", name: "Scala", check: "ai", mode: "java" },
  { id: "julia", name: "Julia", check: "ai", mode: "plain" },
  { id: "matlab", name: "MATLAB / Octave", check: "ai", mode: "plain" },
  { id: "haskell", name: "Haskell", check: "ai", mode: "plain" },
  { id: "elixir", name: "Elixir", check: "ai", mode: "plain" },
  { id: "lua", name: "Lua", check: "ai", mode: "plain" },
  { id: "solidity", name: "Solidity", check: "ai", mode: "javascript" },
  { id: "html", name: "HTML & CSS", check: "ai", mode: "plain" },
  { id: "asm", name: "Assembly (x86-64)", check: "ai", mode: "plain" },
];
export const codeLang = (id: string): CodeLang => CODE_LANGS.find((l) => l.id === id) ?? { id, name: id, check: "ai", mode: "plain" };

export const RUNS_LOCALLY: Record<CodeCheck, string> = {
  js: "Runs in your browser.",
  py: "Runs in your browser with Pyodide. The first run downloads Python (about 10 MB).",
  sql: "Runs in your browser with SQLite.",
  ai: "This language can't run in a browser. Claude traces your program and reports what it would print.",
};

const TIME_LIMIT = 8_000;

/* ------------------------------------------------------------------ */
/* JavaScript                                                          */
/* ------------------------------------------------------------------ */

const JS_WORKER = String.raw`
const fmt = (v, depth = 0) => {
  if (typeof v === "string") return depth ? JSON.stringify(v) : v;
  if (v === undefined) return "undefined";
  if (typeof v === "function") return "[Function " + (v.name || "anonymous") + "]";
  if (typeof v === "bigint") return v + "n";
  if (v instanceof Error) return v.name + ": " + v.message;
  if (v instanceof Map) return "Map(" + v.size + ") {" + [...v].map(([k, x]) => fmt(k, 1) + " => " + fmt(x, 1)).join(", ") + "}";
  if (v instanceof Set) return "Set(" + v.size + ") {" + [...v].map((x) => fmt(x, 1)).join(", ") + "}";
  if (Array.isArray(v)) return depth > 3 ? "[Array]" : "[" + v.map((x) => fmt(x, depth + 1)).join(", ") + "]";
  if (v && typeof v === "object") {
    if (depth > 3) return "[Object]";
    const name = v.constructor && v.constructor !== Object ? v.constructor.name + " " : "";
    return name + "{ " + Object.entries(v).map(([k, x]) => k + ": " + fmt(x, depth + 1)).join(", ") + " }";
  }
  return String(v);
};
const send = (kind, args) => postMessage({ type: "line", kind, text: args.map((a) => fmt(a)).join(" ") });
console.log = (...a) => send("out", a);
console.info = (...a) => send("out", a);
console.debug = (...a) => send("out", a);
console.warn = (...a) => send("err", a);
console.error = (...a) => send("err", a);
console.table = (d) => send("out", [d]);
const deq = (a, b) => {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || !a || !b || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deq(a[k], b[k]));
};
self.assert = (c, m) => { if (!c) throw new Error(m || "Assertion failed"); };
self.assertEqual = (a, b, m) => { if (!deq(a, b)) throw new Error((m ? m + ": " : "") + "expected " + fmt(b, 1) + ", got " + fmt(a, 1)); };
// Top-level let, const and class become globals so the terminal can reach them.
const hoist = (src) => src
  .replace(/^(\s*)(?:const|let)\s+(?=[\w$\[{])/gm, "$1var ")
  .replace(/^(\s*)class\s+([\w$]+)/gm, "$1var $2 = class $2");
const geval = eval;
const errText = (e) => (e && e.stack ? String(e.stack).split("\n").filter((l) => !/blob:|eval at|<anonymous>:|at geval|at self\./.test(l)).slice(0, 6).join("\n") : String(e));
onmessage = async (ev) => {
  const m = ev.data;
  if (m.type === "run") {
    let ok = true;
    try {
      let r = geval(hoist(m.code));
      if (r && typeof r.then === "function") await r;
    } catch (e) { ok = false; postMessage({ type: "line", kind: "err", text: errText(e) }); }
    const tests = [];
    if (ok) for (const t of m.tests || []) {
      try { const r = geval(hoist(t.code)); if (r && typeof r.then === "function") await r; tests.push({ name: t.name, passed: true }); }
      catch (e) { tests.push({ name: t.name, passed: false, note: e && e.message ? e.message : String(e) }); }
    }
    postMessage({ type: "done", ok, tests });
  } else if (m.type === "repl") {
    try {
      let r = geval(hoist(m.code));
      if (r && typeof r.then === "function") r = await r;
      if (r !== undefined) postMessage({ type: "line", kind: "info", text: fmt(r, 1) });
    } catch (e) { postMessage({ type: "line", kind: "err", text: errText(e) }); }
    postMessage({ type: "done", ok: true, tests: [] });
  }
};
`;

class WorkerRunner {
  private worker: Worker | null = null;
  constructor(private source: () => Worker) {}
  get alive() {
    return !!this.worker;
  }
  reset() {
    this.worker?.terminate();
    this.worker = null;
  }
  protected ensure(): Worker {
    if (!this.worker) this.worker = this.source();
    return this.worker;
  }
  /** Sends a message and streams lines until "done", with a time limit. */
  send(msg: object, out: Out, limit = TIME_LIMIT): Promise<RunResult> {
    const w = this.ensure();
    return new Promise((resolve) => {
      let timer = 0;
      const arm = () => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          w.removeEventListener("message", onMsg);
          this.reset();
          out({ kind: "err", text: `Stopped after ${limit / 1000} s. Is there a loop that never ends?` });
          resolve({ ok: false, tests: [] });
        }, limit);
      };
      const onMsg = (e: MessageEvent) => {
        const m = e.data as { type: string; kind?: LineKind; text?: string; ok?: boolean; tests?: TestResult[]; loading?: boolean };
        if (m.type === "line") out({ kind: m.kind!, text: m.text! });
        else if (m.type === "status") {
          out({ kind: "info", text: m.text! });
          if (m.loading) arm();
        } else if (m.type === "done") {
          window.clearTimeout(timer);
          w.removeEventListener("message", onMsg);
          resolve({ ok: !!m.ok, tests: m.tests ?? [] });
        }
      };
      w.addEventListener("message", onMsg);
      w.onerror = (e) => {
        e.preventDefault();
        window.clearTimeout(timer);
        w.removeEventListener("message", onMsg);
        this.reset();
        out({ kind: "err", text: `The runner crashed: ${e.message || "unknown error"}` });
        resolve({ ok: false, tests: [] });
      };
      arm();
      w.postMessage(msg);
    });
  }
}

const blobWorker = (src: string, module = false) => () =>
  new Worker(URL.createObjectURL(new Blob([src], { type: "text/javascript" })), module ? { type: "module" } : undefined);

const jsRunner = new WorkerRunner(blobWorker(JS_WORKER));

function stripTs(code: string): string {
  const out = transform(code, { transforms: ["typescript"], disableESTransforms: true }).code;
  return out.replace(/^\s*export\s+(default\s+)?/gm, "");
}

/* ------------------------------------------------------------------ */
/* Python                                                              */
/* ------------------------------------------------------------------ */

const PYODIDE = "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/";

const PY_WORKER = String.raw`
let py = null, ns = null, stdin = [];
const HELPERS = ` + "`" + String.raw`
import ast, sys, traceback
def assert_equal(actual, expected, msg=None):
    if actual != expected:
        raise AssertionError((msg + ": " if msg else "") + f"expected {expected!r}, got {actual!r}")
def __folio_exec(src, ns, show_last):
    tree = ast.parse(src, "<main>")
    last = None
    if show_last and tree.body and isinstance(tree.body[-1], ast.Expr):
        last = ast.Expression(tree.body.pop().value)
    exec(compile(tree, "<main>", "exec"), ns)
    if last is not None:
        r = eval(compile(last, "<main>", "eval"), ns)
        if r is not None:
            print(repr(r))
def __folio_tb(e):
    lines = traceback.format_exception(type(e), e, e.__traceback__)
    keep = [l for l in lines if "/lib/python" not in l and "__folio_exec" not in l and "_pyodide" not in l]
    return "".join(keep).rstrip()
` + "`" + String.raw`;
async function boot() {
  if (py) return;
  postMessage({ type: "status", text: "Loading Python… (first run only)", loading: true });
  const { loadPyodide } = await import("${PYODIDE}pyodide.mjs");
  py = await loadPyodide({ indexURL: "${PYODIDE}" });
  py.setStdout({ batched: (s) => postMessage({ type: "line", kind: "out", text: s }) });
  py.setStderr({ batched: (s) => postMessage({ type: "line", kind: "err", text: s }) });
  py.setStdin({ stdin: () => (stdin.length ? stdin.shift() : undefined), autoEOF: true });
  py.runPython(HELPERS);
}
function fresh() {
  ns = py.globals.get("dict")();
  ns.set("__name__", "__main__");
  ns.set("assert_equal", py.globals.get("assert_equal"));
}
async function exec(src, show) {
  const fn = py.globals.get("__folio_exec");
  try { fn(src, ns, show); return null; }
  catch (e) {
    const msg = String(e && e.message || e);
    return msg;
  } finally { fn.destroy(); }
}
function tidy(msg) {
  const lines = msg.split("\n");
  const start = lines.findIndex((l) => l.includes('File "<main>"'));
  const body = start >= 0 ? ["Traceback (most recent call last):", ...lines.slice(start)] : lines;
  return body.filter((l) => !l.includes("/lib/python") && !l.includes("__folio_exec") && !l.includes("_pyodide") && !l.includes("pyodide.ffi")).join("\n").trim();
}
onmessage = async (ev) => {
  const m = ev.data;
  try { await boot(); } catch (e) { py = null; postMessage({ type: "line", kind: "err", text: "Could not load Python. Check your connection. " + e }); postMessage({ type: "done", ok: false, tests: [] }); return; }
  if (m.type === "run") {
    fresh();
    stdin = (m.stdin || "").split("\n");
    try { await py.loadPackagesFromImports(m.code); } catch {}
    const err = await exec(m.code, false);
    if (err) postMessage({ type: "line", kind: "err", text: tidy(err) });
    const tests = [];
    if (!err) for (const t of m.tests || []) {
      const e = await exec(t.code, false);
      tests.push(e ? { name: t.name, passed: false, note: tidy(e).split("\n").filter(Boolean).pop() } : { name: t.name, passed: true });
    }
    postMessage({ type: "done", ok: !err, tests });
  } else if (m.type === "repl") {
    if (!ns) fresh();
    const err = await exec(m.code, true);
    if (err) postMessage({ type: "line", kind: "err", text: tidy(err) });
    postMessage({ type: "done", ok: !err, tests: [] });
  }
};
`;

const pyRunner = new WorkerRunner(blobWorker(PY_WORKER, true));

/* ------------------------------------------------------------------ */
/* SQL                                                                 */
/* ------------------------------------------------------------------ */

let SQL: Promise<SqlJsStatic> | null = null;
let sqlDb: Database | null = null;
let sqlSetup = "";

function table(r: QueryExecResult): string {
  const rows = r.values.map((row) => row.map((v) => (v === null ? "NULL" : v instanceof Uint8Array ? `<${v.length} bytes>` : String(v))));
  const widths = r.columns.map((c, i) => Math.min(40, Math.max(c.length, ...rows.map((row) => row[i].length))));
  const cut = (s: string, w: number) => (s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w));
  const line = "+" + widths.map((w) => "-".repeat(w + 2)).join("+") + "+";
  const fmtRow = (cells: string[]) => "| " + cells.map((c, i) => cut(c, widths[i])).join(" | ") + " |";
  return [line, fmtRow(r.columns), line, ...rows.map(fmtRow), line, `${rows.length} row${rows.length === 1 ? "" : "s"}`].join("\n");
}

async function freshSql(setup: string): Promise<Database> {
  SQL ??= initSqlJs({ locateFile: () => wasmUrl });
  const S = await SQL;
  const d = new S.Database();
  if (setup.trim()) d.run(setup);
  return d;
}

function canon(r: QueryExecResult | undefined, ordered: boolean): string {
  if (!r) return "[]";
  const rows = r.values.map((row) => JSON.stringify(row.map((v) => (typeof v === "number" ? Math.round(v * 1e6) / 1e6 : v))));
  return JSON.stringify(ordered ? rows : rows.sort());
}

async function runSql(code: string, opts: RunOpts, out: Out): Promise<RunResult> {
  sqlSetup = opts.setup ?? "";
  sqlDb?.close();
  sqlDb = await freshSql(sqlSetup);
  let res: QueryExecResult[];
  try {
    res = sqlDb.exec(code);
  } catch (e) {
    out({ kind: "err", text: `Error: ${e instanceof Error ? e.message : String(e)}` });
    return { ok: false, tests: [] };
  }
  if (!res.length) out({ kind: "info", text: `Done. ${sqlDb.getRowsModified()} row(s) changed.` });
  res.forEach((r) => out({ kind: "out", text: table(r) }));
  const tests: TestResult[] = [];
  if (opts.solution?.trim()) {
    const ref = await freshSql(sqlSetup);
    try {
      const want = ref.exec(opts.solution);
      const ordered = /order\s+by/i.test(opts.solution);
      const a = canon(res[res.length - 1], ordered);
      const b = canon(want[want.length - 1], ordered);
      const wr = want[want.length - 1];
      const gr = res[res.length - 1];
      const note = !gr ? "Your statement returned no rows." : a === b ? undefined : `Expected ${wr?.values.length ?? 0} row(s) with columns ${wr?.columns.join(", ") ?? "none"}; got ${gr.values.length} with ${gr.columns.join(", ")}.`;
      tests.push({ name: ordered ? "Same rows, in the same order, as the expected result" : "Same rows as the expected result", passed: a === b, note });
    } finally {
      ref.close();
    }
  }
  return { ok: true, tests };
}

async function replSql(code: string, out: Out): Promise<void> {
  sqlDb ??= await freshSql(sqlSetup);
  try {
    const res = sqlDb.exec(code);
    if (!res.length) out({ kind: "info", text: `Done. ${sqlDb.getRowsModified()} row(s) changed.` });
    res.forEach((r) => out({ kind: "out", text: table(r) }));
  } catch (e) {
    out({ kind: "err", text: `Error: ${e instanceof Error ? e.message : String(e)}` });
  }
}

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

export async function runCode(lang: CodeLang, code: string, opts: RunOpts, out: Out, signal?: AbortSignal): Promise<RunResult> {
  if (lang.check === "js") {
    let src = code;
    let tests = opts.tests;
    if (lang.mode === "typescript") {
      try {
        src = stripTs(code);
        tests = tests?.map((t) => ({ ...t, code: stripTs(t.code) }));
      } catch (e) {
        out({ kind: "err", text: `TypeScript syntax error: ${e instanceof Error ? e.message : String(e)}` });
        return { ok: false, tests: [] };
      }
    }
    jsRunner.reset();
    return jsRunner.send({ type: "run", code: src, tests }, out);
  }
  if (lang.check === "py") return pyRunner.send({ type: "run", code, tests: opts.tests, stdin: opts.stdin }, out, pyRunner.alive ? TIME_LIMIT : 90_000);
  if (lang.check === "sql") return runSql(code, opts, out);
  out({ kind: "info", text: `Claude is tracing your ${lang.name} program…` });
  const r = await claude.aiRun(lang.name, code, opts.stdin ?? "", opts.tests ?? [], { signal });
  if (!r.compiles) out({ kind: "err", text: r.stderr || "Does not compile." });
  else {
    if (r.stdout) out({ kind: "out", text: r.stdout.replace(/\n$/, "") });
    if (r.stderr) out({ kind: "err", text: r.stderr });
  }
  return { ok: r.compiles && !r.stderr.trim(), tests: r.compiles ? r.tests : [] };
}

/** Runs one line typed into the terminal, in the same session as the last run. */
export async function replCode(lang: CodeLang, input: string, out: Out): Promise<void> {
  if (lang.check === "js") {
    const src = lang.mode === "typescript" ? stripTs(input) : input;
    await jsRunner.send({ type: "repl", code: src }, out);
  } else if (lang.check === "py") await pyRunner.send({ type: "repl", code: input }, out, pyRunner.alive ? TIME_LIMIT : 90_000);
  else if (lang.check === "sql") await replSql(input, out);
  else out({ kind: "info", text: `${lang.name} has no live terminal here. Press Run to have Claude trace the whole program.` });
}

export function stopCode(lang: CodeLang) {
  if (lang.check === "js") jsRunner.reset();
  if (lang.check === "py") pyRunner.reset();
}

export const hasRepl = (lang: CodeLang) => lang.check !== "ai";
