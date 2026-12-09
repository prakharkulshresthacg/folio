import { FolderOpen, GitBranch, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { fetchRepoFiles, folderEntries, loadRepo, parseRepoUrl, planFiles, type RepoFile, type RepoInfo } from "../lib/github";
import { addRepo } from "../lib/ingest";
import { Note, errorText, toast } from "./ui";

type Source =
  | { kind: "github"; info: RepoInfo }
  | { kind: "folder"; root: string; byPath: Map<string, File> };

function kb(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/**
 * Add a code repository to the library: a public GitHub link, or a folder
 * from this computer (for private repos). Each chosen file becomes a page.
 */
export function RepoAdder({ courseId, submitLabel = "Add", onAdded }: { courseId?: string; submitLabel?: string; onAdded: (docId: string) => void | Promise<void> }) {
  const [link, setLink] = useState("");
  const [source, setSource] = useState<Source | null>(null);
  const [files, setFiles] = useState<RepoFile[]>([]);
  const [skipped, setSkipped] = useState(0);
  const [title, setTitle] = useState("");
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState<{ done: number; total: number } | null>(null);
  const [err, setErr] = useState("");
  const folder = useRef<HTMLInputElement>(null);
  const stop = useRef<AbortController | null>(null);
  const spec = parseRepoUrl(link);

  const reset = () => {
    setSource(null);
    setFiles([]);
    setErr("");
    setFilter("");
  };

  const load = async () => {
    if (!spec) return;
    reset();
    setLoading(true);
    try {
      const info = await loadRepo(spec);
      setSource({ kind: "github", info });
      setFiles(info.files);
      setSkipped(info.skipped);
      setTitle(info.spec.path ? `${info.spec.path.split("/").pop()} — ${info.spec.repo}` : info.spec.repo);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setLoading(false);
    }
  };

  const pickFolder = (list: FileList) => {
    if (!list.length) return;
    reset();
    const { root, entries } = folderEntries(list);
    const plan = planFiles(entries);
    if (!plan.files.length) return setErr("No readable text or code files in that folder.");
    setSource({ kind: "folder", root, byPath: new Map(entries.map((e) => [e.path, e.file])) });
    setFiles(plan.files);
    setSkipped(plan.skipped);
    setTitle(root);
  };

  const chosen = files.filter((f) => f.pick);
  const bytes = chosen.reduce((s, f) => s + f.size, 0);
  const shown = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return q ? files.filter((f) => f.path.toLowerCase().includes(q)) : files;
  }, [files, filter]);

  const toggle = (path: string) => setFiles((fs) => fs.map((f) => (f.path === path ? { ...f, pick: !f.pick } : f)));
  const setShown = (pick: boolean) => {
    const set = new Set(shown.map((f) => f.path));
    setFiles((fs) => fs.map((f) => (set.has(f.path) ? { ...f, pick } : f)));
  };

  const save = async () => {
    if (!source || !chosen.length) return;
    // Docs first, then source, the order planFiles ranks them in.
    const order = [...chosen].sort((a, b) => a.rank - b.rank || a.path.localeCompare(b.path)).map((f) => f.path);
    setSaving({ done: 0, total: order.length });
    stop.current = new AbortController();
    try {
      let texts: { path: string; text: string }[];
      if (source.kind === "github") {
        texts = await fetchRepoFiles(source.info, order, (done, total) => setSaving({ done, total }), stop.current.signal);
      } else {
        texts = [];
        for (const p of order) {
          const t = await source.byPath.get(p)!.text();
          if (t.trim() && !t.includes(String.fromCharCode(0))) texts.push({ path: p, text: t });
          setSaving({ done: texts.length, total: order.length });
        }
      }
      const src = source.kind === "github" ? `${source.info.name}@${source.info.spec.ref}` : `${source.root} (local folder)`;
      const id = await addRepo({
        title: title || (source.kind === "github" ? source.info.spec.repo : source.root),
        source: src,
        description: source.kind === "github" ? source.info.description : "",
        files: texts,
        courseId,
      });
      await onAdded(id);
    } catch (e) {
      if ((e as Error).name !== "AbortError") toast(errorText(e), { kind: "error" });
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="repo-adder stack">
      <div className="repo-source">
        <label className="field grow">
          <span className="caps">GitHub repository</span>
          <div className="cluster" style={{ gap: 8, flexWrap: "nowrap" }}>
            <input
              className="input"
              value={link}
              onChange={(e) => setLink(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && spec) void load();
              }}
              placeholder="github.com/owner/repo, or owner/repo"
              spellCheck={false}
              autoComplete="off"
            />
            <button className="btn primary" onClick={load} disabled={!spec || loading}>
              <GitBranch aria-hidden="true" />
              {loading ? "Reading…" : "Read repo"}
            </button>
          </div>
          <span className="hint mono">{link.trim() && !spec ? "That doesn't look like a GitHub repository link." : "Public repos. A link to a folder (…/tree/main/src) reads just that folder."}</span>
        </label>
        <div className="repo-local cluster">
          <span className="small">Private repo, or code on this computer?</span>
          <button className="btn small" onClick={() => folder.current?.click()} disabled={loading || !!saving}>
            <FolderOpen aria-hidden="true" />
            Choose a folder
          </button>
          <input
            ref={folder}
            type="file"
            hidden
            multiple
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
            onChange={(e) => {
              if (e.target.files) pickFolder(e.target.files);
              e.target.value = "";
            }}
          />
          <span className="hint mono">Read on this device. Nothing is uploaded.</span>
        </div>
      </div>

      {err && <Note kind="error">{err}</Note>}

      {source && (
        <>
          <div className="photo-bar">
            <label className="field" style={{ flex: "1 1 260px" }}>
              <span className="caps">Title</span>
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="cluster photo-actions">
              <button className="btn primary" onClick={save} disabled={!!saving || !chosen.length}>
                {saving ? `Fetching ${saving.done} of ${saving.total}…` : `${submitLabel} ${chosen.length} file${chosen.length === 1 ? "" : "s"}${submitLabel === "Add" ? " to library" : ""}`}
              </button>
              {saving && source.kind === "github" && (
                <button className="btn small ghost" onClick={() => stop.current?.abort()}>
                  Stop
                </button>
              )}
            </div>
          </div>

          {source.kind === "github" && source.info.description && <p className="muted small measure">{source.info.description}</p>}
          {source.kind === "github" && source.info.truncated && <Note kind="warn">This repository is very large, so GitHub sent only part of the file list. Paste a link to one folder to study it in full.</Note>}

          <div className="repo-files">
            <div className="repo-files-bar cluster">
              <span className="mono small">
                <b>{chosen.length}</b> of {files.length} chosen · {kb(bytes)}
                {skipped > 0 && <span className="faint"> · {skipped} skipped (images, builds, lockfiles, very large files)</span>}
              </span>
              <span className="grow" />
              <label className="repo-filter">
                <Search aria-hidden="true" />
                <input className="input" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter files" aria-label="Filter files" />
              </label>
              <button className="btn small ghost" onClick={() => setShown(true)}>
                Choose {filter ? "shown" : "all"}
              </button>
              <button className="btn small ghost" onClick={() => setShown(false)}>
                Clear {filter ? "shown" : "all"}
              </button>
            </div>
            <ul className="repo-list" aria-label="Files">
              {shown.map((f) => (
                <li key={f.path}>
                  <label>
                    <input type="checkbox" checked={f.pick} onChange={() => toggle(f.path)} />
                    <span className="mono path">{f.path}</span>
                    <span className="mono faint size">{kb(f.size)}</span>
                  </label>
                </li>
              ))}
              {!shown.length && <li className="muted small">No files match “{filter}”.</li>}
            </ul>
          </div>
          <span className="hint mono">Chosen first: the README and docs, then the source. Each file becomes a page; the outline lists every file.</span>
        </>
      )}
    </div>
  );
}
