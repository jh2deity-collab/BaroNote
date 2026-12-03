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

/**
 * The recognizer ends a line at every short pause, which reads as broken sentences. Lines that follow each other
 * within a few seconds are joined into one readable line, up to a sensible length.
 */
export function mergeLines(lines: TranscriptLine[]): TranscriptLine[] {
  const MAX_GAP_SEC = 6;
  const MAX_CHARS = 110;
  const out: TranscriptLine[] = [];
  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;
    const last = out.at(-1);
    if (last && line.at - last.at <= MAX_GAP_SEC && last.text.length + text.length < MAX_CHARS) {
      out[out.length - 1] = { text: `${last.text} ${text}`, at: last.at };
    } else {
      out.push({ text, at: line.at });
    }
  }
  return out;
}

export function saveTranscript(session: TranscriptSession) {
  const lines = mergeLines(session.lines);
  if (lines.length === 0) return;
  const all = readAll();
  all[String(session.startedAt)] = { ...session, lines };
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

/** Saves a corrected line of a transcript. */
export function updateLine(startedAt: number, index: number, text: string) {
  const all = readAll();
  const session = all[String(startedAt)];
  if (!session || !session.lines[index]) return;
  const clean = text.trim();
  if (!clean) return;
  session.lines[index] = { ...session.lines[index], text: clean };
  window.localStorage.setItem(KEY, JSON.stringify(all));
}
