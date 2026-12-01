// Transcripts of phone recordings, kept on the device (localStorage). Keyed by the recording's start time.

export interface TranscriptLine {
  text: string;
  /** Seconds from the start of the recording. */
  at: number;
}

export interface TranscriptSession {
  startedAt: number;
  title: string;
  lines: TranscriptLine[];
}

const KEY = "baronote.transcripts";
const LIMIT = 200;

function readAll(): Record<string, TranscriptSession> {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? "{}") as Record<string, TranscriptSession>;
  } catch {
    return {};
  }
}

export function saveTranscript(session: TranscriptSession) {
  if (session.lines.length === 0) return;
  const all = readAll();
  all[String(session.startedAt)] = session;
  // Keep the newest sessions only.
  const kept = Object.values(all)
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, LIMIT);
  window.localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(kept.map((s) => [String(s.startedAt), s]))));
}

export function removeTranscript(startedAt: number) {
  const all = readAll();
  delete all[String(startedAt)];
  window.localStorage.setItem(KEY, JSON.stringify(all));
}

export function loadTranscripts(): TranscriptSession[] {
  if (typeof window === "undefined") return [];
  return Object.values(readAll()).sort((a, b) => b.startedAt - a.startedAt);
}
