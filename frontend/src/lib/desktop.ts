// Desktop transcription (A: same Wi-Fi, plain HTTP). The phone uploads its recordings to the BaroNote desktop,
// which transcribes them with Deepgram; the finished transcript comes back and joins the 녹취 list.
// Connection details stay on this phone only.

import { formatRecorded } from "./phone-format";
import { listNativeRecordings, readNativeAudio, type NativeRecording } from "./call-recorder";
import { loadTranscripts, saveTranscript } from "./transcript-store";

const LINK_KEY = "baronote.desktop";
const MAP_KEY = "baronote.desktopMap";

export interface DesktopLink {
  base: string;
  token: string;
  name: string;
}

interface UploadEntry {
  sessionId: string;
  startedAt: number;
  done: boolean;
  note?: string;
}

interface SessionDetail {
  id: string;
  status: string;
  segments: { text: string; start_sec: number }[];
}

export interface SyncResult {
  uploaded: number;
  finished: number;
  pending: number;
}

/* ---- connection -------------------------------------------------------- */

export function loadLink(): DesktopLink | null {
  try {
    const raw = window.localStorage.getItem(LINK_KEY);
    return raw ? (JSON.parse(raw) as DesktopLink) : null;
  } catch {
    return null;
  }
}

function saveLink(link: DesktopLink) {
  window.localStorage.setItem(LINK_KEY, JSON.stringify(link));
}

export function clearLink() {
  window.localStorage.removeItem(LINK_KEY);
  window.localStorage.removeItem(MAP_KEY);
}

/** Accepts "192.168.0.10:8000" or "http://192.168.0.10:8000" and returns a clean base address. */
export function normalizeBase(raw: string): string | null {
  let value = raw.trim().replace(/\/+$/, "");
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  try {
    const url = new URL(value);
    if (!url.hostname) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

async function request<T>(base: string, path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new Error("데스크톱에 연결하지 못했습니다. 같은 Wi-Fi인지, 주소와 포트가 맞는지 확인하세요.");
  }
  if (res.status === 401) {
    clearLink();
    throw new Error("데스크톱 연결이 해제되었습니다. 다시 연결하세요.");
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* not JSON */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

/** Exchanges the 6-digit code shown on the desktop for a device token. */
export async function pairDesktop(rawAddress: string, code: string, name: string): Promise<DesktopLink> {
  const base = normalizeBase(rawAddress);
  if (!base) throw new Error("주소 형식이 올바르지 않습니다. 예: 192.168.0.10:8000");
  const body = await request<{ device: { name: string }; token: string }>(base, "/api/devices/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name }),
  });
  const link = { base, token: body.token, name: body.device.name };
  saveLink(link);
  return link;
}

/* ---- sync ---------------------------------------------------------------- */

function readMap(): Record<string, UploadEntry> {
  try {
    return JSON.parse(window.localStorage.getItem(MAP_KEY) ?? "{}") as Record<string, UploadEntry>;
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, UploadEntry>) {
  window.localStorage.setItem(MAP_KEY, JSON.stringify(map));
}

async function upload(link: DesktopLink, rec: NativeRecording): Promise<{ id: string }> {
  const blob = await readNativeAudio(rec.name);
  const form = new FormData();
  form.append("file", blob, rec.name);
  form.append("client_ref", `native-${rec.name}`);
  form.append("title", rec.title || `이동 녹음 ${formatRecorded(new Date(rec.startedAt).toISOString())}`);
  form.append("duration_sec", String(rec.durationSec));
  form.append("recorded_at", new Date(rec.startedAt).toISOString());
  return request<{ id: string }>(link.base, "/api/devices/recordings", { method: "POST", body: form }, link.token);
}

function titleFor(rec: NativeRecording): string {
  const existing = loadTranscripts().find((s) => s.startedAt === rec.startedAt);
  return rec.title || existing?.title || `이동 녹음 ${formatRecorded(new Date(rec.startedAt).toISOString())}`;
}

/**
 * Uploads new recordings and collects finished transcripts. Safe to call often: a recording is uploaded once,
 * and a transcript is saved once the desktop has finished it.
 */
export async function syncDesktop(): Promise<SyncResult> {
  const link = loadLink();
  const empty = { uploaded: 0, finished: 0, pending: 0 };
  if (!link) return empty;

  const recordings = await listNativeRecordings();
  const byName = new Map(recordings.map((r) => [r.name, r]));
  const map = readMap();
  let uploaded = 0;

  for (const rec of recordings) {
    if (map[rec.name]) continue;
    try {
      const res = await upload(link, rec);
      map[rec.name] = { sessionId: res.id, startedAt: rec.startedAt, done: false };
      uploaded += 1;
    } catch (e) {
      if (e instanceof Error && /연결이 해제/.test(e.message)) throw e;
      // Not uploaded: try again on the next sync.
    }
    writeMap(map);
  }

  let finished = 0;
  let pending = 0;
  for (const [name, entry] of Object.entries(map)) {
    if (entry.done) continue;
    const rec = byName.get(name);
    if (!rec) continue; // deleted on the phone
    let detail: SessionDetail;
    try {
      detail = await request<SessionDetail>(link.base, `/api/sessions/${entry.sessionId}`, {}, link.token);
    } catch (e) {
      if (e instanceof Error && /연결이 해제/.test(e.message)) throw e;
      pending += 1;
      continue;
    }
    if (detail.status === "ready" || detail.status === "transcribed") {
      const lines = detail.segments.map((s) => ({ text: s.text, at: s.start_sec }));
      saveTranscript({ startedAt: rec.startedAt, title: titleFor(rec), lines });
      entry.done = true;
      finished += 1;
    } else if (detail.status === "error") {
      entry.done = true;
      entry.note = "데스크톱에서 받아쓰지 못했습니다.";
    } else if (detail.status === "awaiting_transcription") {
      entry.done = true;
      entry.note = "데스크톱에 Deepgram 키가 없어 받아쓰지 못했습니다.";
    } else {
      pending += 1;
    }
    writeMap(map);
  }

  return { uploaded, finished, pending };
}

/** Notes for recordings the desktop could not transcribe, keyed by recording name. */
export function desktopNotes(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, entry] of Object.entries(readMap())) if (entry.note) out[name] = entry.note;
  return out;
}
