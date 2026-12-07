/** Text to speech for audio overviews, and live dictation for recording lectures. */

export const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;

export function voices(): SpeechSynthesisVoice[] {
  if (!canSpeak) return [];
  return speechSynthesis.getVoices().filter((v) => /^en/i.test(v.lang) || v.default);
}

export function onVoicesChanged(cb: () => void): () => void {
  if (!canSpeak) return () => undefined;
  speechSynthesis.addEventListener("voiceschanged", cb);
  return () => speechSynthesis.removeEventListener("voiceschanged", cb);
}

/** Two distinct voices for the two hosts, preferring the user's choice for A. */
export function hostVoices(preferred: string): [SpeechSynthesisVoice | undefined, SpeechSynthesisVoice | undefined] {
  const all = voices();
  const a = all.find((v) => v.voiceURI === preferred) ?? all.find((v) => v.default) ?? all[0];
  const b = all.find((v) => v !== a && v.lang === a?.lang) ?? all.find((v) => v !== a) ?? a;
  return [a, b];
}

export function speak(text: string, opts: { voice?: SpeechSynthesisVoice; rate?: number; onEnd?: () => void }): void {
  if (!canSpeak) return;
  const u = new SpeechSynthesisUtterance(text);
  if (opts.voice) u.voice = opts.voice;
  u.rate = opts.rate ?? 1;
  u.onend = () => opts.onEnd?.();
  u.onerror = () => opts.onEnd?.();
  speechSynthesis.speak(u);
}

export function stopSpeaking(): void {
  if (canSpeak) speechSynthesis.cancel();
}

interface RecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionCtor = new () => RecognitionLike;

function ctor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

export const canDictate = typeof window !== "undefined" && !!ctor();

export interface Dictation {
  stop: () => void;
}

/** Live transcription in the browser. Chrome and Edge send audio to their own speech service. */
export function dictate(handlers: { onText: (finalText: string, interim: string) => void; onError: (msg: string) => void; onEnd: () => void }): Dictation | null {
  const C = ctor();
  if (!C) return null;
  const rec = new C();
  rec.continuous = true;
  rec.interimResults = true;
  rec.lang = navigator.language || "en-US";
  let finalText = "";
  let stopped = false;
  rec.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const r = e.results[i];
      if (r.isFinal) finalText += (finalText ? " " : "") + r[0].transcript.trim();
      else interim += r[0].transcript;
    }
    handlers.onText(finalText, interim);
  };
  rec.onerror = (e) => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    handlers.onError(e.error === "not-allowed" ? "Microphone access was blocked. Allow it in the browser's site settings." : `Dictation stopped: ${e.error}.`);
  };
  rec.onend = () => {
    // The browser ends recognition after silence; keep going until the user stops.
    if (!stopped) {
      try {
        rec.start();
        return;
      } catch {
        // fall through
      }
    }
    handlers.onEnd();
  };
  rec.start();
  return {
    stop: () => {
      stopped = true;
      rec.stop();
    },
  };
}
