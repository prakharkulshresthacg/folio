import { Download, FileUp, SquarePlay } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { addVideo } from "../lib/ingest";
import { href } from "../lib/router";
import { useSettings } from "../lib/settings";
import { embedUrl, fetchTranscript, fetchVideoInfo, parseTranscript, parseYouTubeId } from "../lib/youtube";
import { errorText, toast } from "./ui";

/**
 * Paste a YouTube link, then its transcript (from YouTube's own transcript
 * panel, or a .srt/.vtt file). Calls onAdded with the new document's id.
 */
export function YouTubeAdder({ courseId, submitLabel = "Add video", onAdded }: { courseId?: string; submitLabel?: string; onAdded: (docId: string) => void | Promise<void> }) {
  const [link, setLink] = useState("");
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [transcript, setTranscript] = useState("");
  const [busy, setBusy] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [fetchErr, setFetchErr] = useState("");
  const tried = useRef<string | null>(null);
  const key = useSettings().transcriptKey.trim();
  const fileRef = useRef<HTMLInputElement>(null);
  const id = parseYouTubeId(link);
  const parsed = transcript.trim() ? parseTranscript(transcript) : null;
  const words = parsed ? parsed.segments.reduce((n, s) => n + s.text.split(/\s+/).filter(Boolean).length, 0) : 0;

  useEffect(() => {
    if (!id) return;
    let live = true;
    void fetchVideoInfo(id).then((info) => {
      if (!live || !info) return;
      setTitle((t) => t || info.title);
      setAuthor(info.author);
    });
    return () => {
      live = false;
    };
  }, [id]);

  const getTranscript = async (vid: string, signal?: AbortSignal) => {
    setFetching(true);
    setFetchErr("");
    try {
      const r = await fetchTranscript(vid, key, signal);
      setTranscript(r.text);
      if (r.title) setTitle((t) => t || r.title!);
      if (r.author) setAuthor((a) => a || r.author!);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setFetchErr(errorText(e));
    } finally {
      if (!signal?.aborted) setFetching(false);
    }
  };

  // With a key, fetch the transcript as soon as a valid link is in, once per video.
  useEffect(() => {
    if (!id || !key || transcript.trim() || tried.current === id) return;
    tried.current = id;
    const ctl = new AbortController();
    void getTranscript(id, ctl.signal);
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, key]);

  const submit = async () => {
    if (!id) return toast("Paste a YouTube link first.");
    if (words < 20) return toast("Paste the video's transcript (at least a few sentences).");
    setBusy(true);
    try {
      const docId = await addVideo({ youtubeId: id, title: title || "YouTube video", author, transcript, courseId });
      await onAdded(docId);
    } catch (e) {
      toast(errorText(e), { kind: "error" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="yt-add">
      <label className="field">
        <span className="caps">YouTube link</span>
        <input className="input" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://www.youtube.com/watch?v=… or https://youtu.be/…" inputMode="url" />
        {link.trim() && !id && <span className="hint mono">That doesn't look like a YouTube video link.</span>}
      </label>

      {id && (
        <div className="yt-preview">
          <div className="video-frame">
            <iframe src={embedUrl(id)} title="Video preview" allow="encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
          </div>
          <label className="field">
            <span className="caps">Title</span>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. MIT 6.006 Lecture 3: Sorting" />
            {author && <span className="hint mono">{author}</span>}
          </label>
        </div>
      )}

      <div className="field">
        <div className="between">
          <span className="caps">Transcript</span>
          <span className="cluster" style={{ gap: 6 }}>
            {key && id && (
              <button type="button" className="btn tiny ghost" onClick={() => void getTranscript(id)} disabled={fetching}>
                <Download aria-hidden="true" />
                {fetching ? "Fetching…" : transcript.trim() ? "Fetch again" : "Fetch transcript"}
              </button>
            )}
            <button type="button" className="btn tiny ghost" onClick={() => fileRef.current?.click()}>
              <FileUp aria-hidden="true" />
              Use a .srt or .vtt file
            </button>
          </span>
          <input
            ref={fileRef}
            type="file"
            accept=".srt,.vtt,.txt,text/vtt,text/plain"
            hidden
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) setTranscript(await f.text());
            }}
          />
        </div>
        {key ? (
          <p className={`hint mono ${fetchErr ? "error" : ""}`} role="status">
            {fetching ? "Fetching the transcript from TranscriptYT…" : fetchErr ? fetchErr : id ? (transcript.trim() ? "Transcript filled in automatically. Edit it if you like." : "Paste a link and the transcript fills in automatically.") : "Paste a link and the transcript fills in automatically."}
          </p>
        ) : (
          <p className="hint mono">
            Want it filled in automatically? Add a TranscriptYT key in <a href={href("settings")}>Settings</a>.
          </p>
        )}
        <details className="yt-howto" open={!transcript && (!key || !!fetchErr)}>
          <summary className="small">How to copy a transcript from YouTube (30 seconds)</summary>
          <ol className="small">
            <li>Open the video on youtube.com and press <b>…more</b> under the title.</li>
            <li>Scroll down and press <b>Show transcript</b>. A panel opens beside the video.</li>
            <li>Click inside the panel, select it all (drag from the first line to the last, or Ctrl+A inside it) and copy.</li>
            <li>Paste it below. Keep the timestamps: Folio uses them to jump the video to each part.</li>
          </ol>
          <p className="faint small">No transcript on the video? Write your own notes below while you watch, or paste lecture notes. They are linked to the video too.</p>
        </details>
        <textarea
          className="textarea"
          style={{ minHeight: 180 }}
          value={transcript}
          onChange={(e) => setTranscript(e.target.value)}
          placeholder={"0:00\nWelcome back. Today we're looking at…\n0:12\nThe first idea is…"}
          aria-label="Transcript"
        />
        <span className="hint mono">
          {parsed
            ? `${words} words · ${parsed.timed ? `${parsed.segments.length} timestamped lines` : "no timestamps found, added as notes"}`
            : "Waiting for the transcript"}
        </span>
      </div>

      <div>
        <button className="btn primary" onClick={submit} disabled={busy || !id || words < 20}>
          <SquarePlay aria-hidden="true" />
          {busy ? "Adding…" : submitLabel}
        </button>
      </div>
    </div>
  );
}
