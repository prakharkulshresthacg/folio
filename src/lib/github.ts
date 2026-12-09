/**
 * Read a public GitHub repository (or a local folder) as study material.
 * Uses the GitHub REST API for the file list (2 requests) and
 * raw.githubusercontent.com for file contents (not rate limited the same way).
 */

export interface RepoSpec {
  owner: string;
  repo: string;
  ref?: string;
  path?: string;
}

export interface RepoFile {
  path: string;
  size: number;
  /** Chosen by default: docs and source, under the size budget. */
  pick: boolean;
  /** Lower comes first: README, docs, then source by depth. */
  rank: number;
}

export interface RepoInfo {
  spec: Required<Pick<RepoSpec, "owner" | "repo" | "ref">> & { path: string };
  name: string;
  description: string;
  files: RepoFile[];
  truncated: boolean;
  skipped: number;
}

const NL = String.fromCharCode(10);

export function parseRepoUrl(input: string): RepoSpec | null {
  const s = input.trim().replace(/\.git$/, "").replace(/\/+$/, "");
  if (!s) return null;
  const short = /^([\w.-]+)\/([\w.-]+)$/.exec(s);
  if (short) return { owner: short[1], repo: short[2] };
  const m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)(?:\/(?:tree|blob)\/([^/]+)(?:\/(.+))?)?/i.exec(s);
  if (!m) return null;
  return { owner: m[1], repo: m[2], ref: m[3], path: m[4] ? decodeURIComponent(m[4]) : undefined };
}

const TEXT_EXT =
  /\.(md|mdx|markdown|txt|rst|adoc|ipynb|py|pyi|js|jsx|mjs|cjs|ts|tsx|vue|svelte|astro|java|kt|kts|scala|go|rs|c|h|cc|cpp|cxx|hpp|hh|cs|fs|swift|m|mm|rb|php|pl|lua|r|jl|dart|ex|exs|erl|hs|ml|clj|elm|zig|nim|sol|sql|graphql|gql|proto|sh|bash|zsh|ps1|bat|html|htm|css|scss|sass|less|json|jsonc|yaml|yml|toml|ini|cfg|conf|xml|gradle|cmake|tex|bib|csv|env\.example)$/i;
const TEXT_NAMES = /^(readme|license|licence|contributing|changelog|makefile|dockerfile|procfile|gemfile|rakefile|justfile|\.gitignore|\.env\.example)(\.[a-z]+)?$/i;
const SKIP_DIRS =
  /(^|\/)(node_modules|vendor|dist|build|out|target|coverage|\.git|\.next|\.nuxt|\.svelte-kit|\.venv|venv|env|__pycache__|\.idea|\.vscode|\.cache|bower_components|Pods|DerivedData|\.gradle|bin|obj)(\/|$)/i;
const SKIP_FILES = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|poetry\.lock|Pipfile\.lock|Cargo\.lock|composer\.lock|Gemfile\.lock|go\.sum)$|\.min\.(js|css)$|\.map$|\.snap$/i;

/** Per-file and total limits, so a huge repo doesn't flood the library. */
export const MAX_FILE_BYTES = 150_000;
export const PICK_BUDGET_BYTES = 700_000;
export const PICK_MAX_FILES = 120;

function isText(path: string): boolean {
  const name = path.split("/").pop() ?? path;
  return TEXT_EXT.test(name) || TEXT_NAMES.test(name);
}

function rankOf(path: string): number {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  const depth = path.split("/").length - 1;
  if (/^readme/.test(name)) return depth;
  if (/^(license|licence|changelog|history|code_of_conduct|security)(\.|$)/.test(name)) return 85 + depth;
  if (/\.(md|mdx|rst|txt|adoc|ipynb)$/.test(name) || /(^|\/)docs?\//i.test(path)) return 10 + depth;
  if (/(^|\/)(test|tests|__tests__|spec|e2e|examples?|fixtures?)\//i.test(path) || /\.(test|spec)\./.test(name)) return 60 + depth;
  if (/\.(json|ya?ml|toml|ini|cfg|conf|xml|csv|lock)$/.test(name) || /^\./.test(name)) return 80 + depth;
  return 20 + depth;
}

/** Sort and pre-select files: docs and source first, under the budget. */
export function planFiles(entries: { path: string; size: number }[]): { files: RepoFile[]; skipped: number } {
  let skipped = 0;
  const keep: RepoFile[] = [];
  for (const e of entries) {
    if (SKIP_DIRS.test(e.path) || SKIP_FILES.test(e.path) || !isText(e.path) || e.size > MAX_FILE_BYTES) {
      skipped++;
      continue;
    }
    keep.push({ path: e.path, size: e.size, pick: false, rank: rankOf(e.path) });
  }
  keep.sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path));
  let bytes = 0;
  let n = 0;
  for (const f of keep) {
    if (f.rank >= 80 && !/(^|\/)package\.json$|pyproject\.toml$|Cargo\.toml$|go\.mod$/.test(f.path)) continue;
    if (n >= PICK_MAX_FILES || bytes + f.size > PICK_BUDGET_BYTES) continue;
    f.pick = true;
    bytes += f.size;
    n++;
  }
  // Keep the familiar folder order for display.
  keep.sort((a, b) => a.path.localeCompare(b.path));
  return { files: keep, skipped };
}

async function gh<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { headers: { Accept: "application/vnd.github+json" }, signal });
  if (res.ok) return (await res.json()) as T;
  if (res.status === 404) throw new Error("Repository not found. Check the link: only public repositories can be read this way. For a private one, choose its folder from your computer instead.");
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get("x-ratelimit-reset"));
    const mins = reset ? Math.max(1, Math.ceil((reset * 1000 - Date.now()) / 60000)) : null;
    throw new Error(`GitHub's limit for anonymous requests is reached${mins ? `. Try again in about ${mins} minute${mins === 1 ? "" : "s"}` : ""}, or choose the folder from your computer.`);
  }
  throw new Error(`GitHub answered ${res.status}. Try again in a minute.`);
}

export async function loadRepo(spec: RepoSpec, signal?: AbortSignal): Promise<RepoInfo> {
  const base = `https://api.github.com/repos/${spec.owner}/${spec.repo}`;
  const meta = await gh<{ full_name: string; description: string | null; default_branch: string }>(base, signal);
  const ref = spec.ref || meta.default_branch;
  const tree = await gh<{ tree: { path: string; type: string; size?: number }[]; truncated: boolean }>(`${base}/git/trees/${encodeURIComponent(ref)}?recursive=1`, signal);
  const prefix = spec.path ? spec.path.replace(/\/+$/, "") + "/" : "";
  const blobs = tree.tree.filter((t) => t.type === "blob" && (!prefix || t.path.startsWith(prefix))).map((t) => ({ path: t.path, size: t.size ?? 0 }));
  if (!blobs.length) throw new Error(prefix ? `No files under “${spec.path}”.` : "This repository has no files.");
  const { files, skipped } = planFiles(blobs);
  if (!files.length) throw new Error("No readable text or code files in this repository.");
  return {
    spec: { owner: spec.owner, repo: spec.repo, ref, path: spec.path ?? "" },
    name: meta.full_name,
    description: meta.description ?? "",
    files,
    truncated: tree.truncated,
    skipped,
  };
}

/** Fetch file contents, a few at a time. */
export async function fetchRepoFiles(
  info: RepoInfo,
  paths: string[],
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<{ path: string; text: string }[]> {
  const { owner, repo, ref } = info.spec;
  const out: { path: string; text: string }[] = new Array(paths.length);
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < paths.length) {
      const i = next++;
      const p = paths[i];
      const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(ref)}/${p.split("/").map(encodeURIComponent).join("/")}`;
      let text = "";
      try {
        const res = await fetch(url, { signal });
        if (res.ok) text = await res.text();
      } catch (e) {
        if ((e as Error).name === "AbortError") throw e;
      }
      out[i] = { path: p, text };
      onProgress?.(++done, paths.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, paths.length) }, worker));
  return out.filter((f) => f && f.text.trim() && !f.text.includes(String.fromCharCode(0)));
}

/** Notebooks: keep markdown and code cells, drop outputs. */
function notebookText(raw: string): string {
  try {
    const nb = JSON.parse(raw) as { cells?: { cell_type: string; source: string | string[] }[] };
    return (nb.cells ?? [])
      .map((c) => (Array.isArray(c.source) ? c.source.join("") : c.source))
      .filter((s) => s.trim())
      .join(NL + NL);
  } catch {
    return raw;
  }
}

/** A file tree as indented text, for the overview page. */
export function treeText(paths: string[]): string {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const p of [...paths].sort()) {
    const parts = p.split("/");
    for (let d = 0; d < parts.length; d++) {
      const key = parts.slice(0, d + 1).join("/");
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(`${"  ".repeat(d)}${parts[d]}${d < parts.length - 1 ? "/" : ""}`);
    }
  }
  return lines.join(NL);
}

const LINES_PER_PAGE = 140;

/**
 * Pages for a repo document. Page 1 is the overview; then each file gets
 * one page (long files are split). Headings are file paths, so the outline
 * doubles as a file browser.
 */
export function repoPages(name: string, description: string, files: { path: string; text: string }[]): { text: string; headings: string[] }[] {
  const pages: { text: string; headings: string[] }[] = [];
  const overview = [
    "Overview",
    `${name}${description ? ` — ${description}` : ""}`,
    `${files.length} file${files.length === 1 ? "" : "s"}:`,
    treeText(files.map((f) => f.path)),
  ];
  pages.push({ text: overview.join(NL + NL), headings: ["Overview"] });
  for (const f of files) {
    const body = (/\.ipynb$/i.test(f.path) ? notebookText(f.text) : f.text).replace(/\r\n?/g, NL).replace(/\t/g, "  ").replace(/\s+$/, "");
    const lines = body.split(NL);
    const parts = Math.max(1, Math.ceil(lines.length / LINES_PER_PAGE));
    for (let k = 0; k < parts; k++) {
      const head = parts > 1 ? `${f.path} (${k + 1} of ${parts})` : f.path;
      // Blank lines become a single space so the page splits only at the heading.
      const chunk = lines
        .slice(k * LINES_PER_PAGE, (k + 1) * LINES_PER_PAGE)
        .map((l) => (l.trim() ? l : " "))
        .join(NL);
      pages.push({ text: head + NL + NL + chunk, headings: [head] });
    }
  }
  return pages;
}

/** Files picked from a local folder (input with webkitdirectory). */
export function folderEntries(list: FileList | File[]): { root: string; entries: { path: string; size: number; file: File }[] } {
  const files = [...list];
  const rel = (f: File) => (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
  const root = rel(files[0] ?? new File([], "folder")).split("/")[0];
  return {
    root,
    entries: files.map((f) => ({ path: rel(f).split("/").slice(1).join("/") || f.name, size: f.size, file: f })),
  };
}
