import type {
  PairedPhone,
  ActionItem,
  AgendaEvent,
  AgendaTask,
  CalendarEvent,
  Contact,
  Health,
  SearchHit,
  SessionDetail,
  SessionSummary,
} from "./types";

// Same-origin by default (Next rewrites /api to the backend), so phones on the LAN work over HTTPS.
// Set NEXT_PUBLIC_API_URL to call a backend on another origin directly.
// Where the API lives. Local app: same origin (Next proxies /api). Phone app on GitHub Pages: the server
// address the user entered on the phone (stored on the device).
export const PAGES_BUILD = process.env.NEXT_PUBLIC_PAGES === "1";
const SERVER_KEY = "baronote.server";

export function getApiBase(): string {
  if (PAGES_BUILD && typeof window !== "undefined") {
    const saved = window.localStorage.getItem(SERVER_KEY);
    if (saved) return saved.replace(/\/+$/, "");
  }
  return (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
}

export function getServerAddress(): string {
  return typeof window === "undefined" ? "" : window.localStorage.getItem(SERVER_KEY) ?? "";
}

export function setServerAddress(url: string) {
  window.localStorage.setItem(SERVER_KEY, url.trim().replace(/\/+$/, ""));
}
const BACKEND_LABEL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export const OFFLINE_MESSAGE =
  `백엔드 서버(${BACKEND_LABEL})에 연결할 수 없습니다. 터미널에서 API 서버가 실행 중인지 확인하세요. ` +
  "(backend: python -m uvicorn app.main:app --port 8000)";

/** Health snapshot, or null if the API is unreachable within `timeoutMs`. */
export async function fetchHealth(timeoutMs = 2500): Promise<Health | null> {
  try {
    const res = await fetch(`${getApiBase()}/api/health`, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? ((await res.json()) as Health) : null;
  } catch {
    return null;
  }
}

/** WebSocket endpoint for real-time transcription of one session. */
export function liveSocketUrl(sessionId: string): string {
  // "localhost" resolves to IPv6 first on Windows, which costs ~200 ms before falling back to IPv4.
  // The API listens on IPv4, so use the literal address for local development.
  const host = location.hostname === "localhost" ? "127.0.0.1" : location.hostname;
  const wsBase = process.env.NEXT_PUBLIC_WS_URL ?? `${location.protocol === "https:" ? "wss" : "ws"}://${host}:8000`;
  return `${wsBase}/ws/live/${sessionId}`;
}

/** Message when the cloud live recorder cannot run (Deepgram key missing), or null when it can. */
export function missingKeysMessage(h: Health | null): string | null {
  if (!h || h.deepgram_configured) return null;
  return "DEEPGRAM_API_KEY가 설정되지 않았습니다. backend/.env에 키를 추가하고 API 서버를 재시작하세요.";
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}${path}`, {
      ...init,
      cache: "no-store",
      headers: isForm ? init.headers : { "Content-Type": "application/json", ...init.headers },
    });
  } catch {
    // fetch() rejects only when the request never got a response: server down, wrong port, or CORS.
    throw new ApiError(0, OFFLINE_MESSAGE);
  }
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* non-JSON error body */
    }
    throw new ApiError(res.status, typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const json = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

export const api = {
  health: () => request<Health>("/api/health"),

  listSessions: () => request<SessionSummary[]>("/api/sessions?limit=200"),
  getSession: (id: string) => request<SessionDetail>(`/api/sessions/${id}`),
  updateSession: (id: string, patch: { title?: string; participants?: string[] }) =>
    request<SessionDetail>(`/api/sessions/${id}`, { method: "PATCH", body: JSON.stringify(patch) }),
  createSession: (title: string, source: "live" | "upload" | "paste", participants: string[] = []) =>
    request<SessionDetail>("/api/sessions", json({ title, source, participants })),
  deleteSession: (id: string) => request<void>(`/api/sessions/${id}`, { method: "DELETE" }),

  uploadAudio: (id: string, file: File | Blob, filename = "recording.webm") => {
    const form = new FormData();
    form.append("file", file, filename);
    return request<SessionDetail>(`/api/sessions/${id}/upload`, { method: "POST", body: form });
  },
  pasteSegments: (
    id: string,
    lines: { speaker_label: string; speaker_name?: string | null; text: string; start_sec?: number; end_sec?: number }[],
  ) =>
    request<SessionDetail>(`/api/sessions/${id}/segments`, json(lines)),
  mapSpeakers: (id: string, mapping: Record<string, string>) =>
    request<SessionDetail>(`/api/sessions/${id}/speakers`, { method: "PATCH", body: JSON.stringify({ mapping }) }),
  analyze: (id: string) => request<SessionDetail>(`/api/sessions/${id}/analyze`, { method: "POST" }),

  setItemStatus: (id: string, status: "suggested" | "approved" | "done" | "dismissed") =>
    request<ActionItem>(`/api/actions/items/${id}`, { method: "PATCH", body: JSON.stringify({ status }) }),
  approveItem: (id: string) => request<ActionItem>(`/api/actions/items/${id}/approve`, { method: "POST" }),
  dismissItem: (id: string) =>
    request<ActionItem>(`/api/actions/items/${id}`, { method: "PATCH", body: JSON.stringify({ status: "dismissed" }) }),
  approveEvent: (id: string) => request<CalendarEvent>(`/api/actions/events/${id}/approve`, { method: "POST" }),
  dismissEvent: (id: string) =>
    request<CalendarEvent>(`/api/actions/events/${id}`, { method: "PATCH", body: JSON.stringify({ status: "dismissed" }) }),

  agendaEvents: () => request<AgendaEvent[]>("/api/calendar/events"),
  agendaTasks: () => request<AgendaTask[]>("/api/calendar/tasks"),
  icsUrl: () => `${getApiBase()}/api/calendar/export.ics`,

  // Mobile pairing (desktop side)
  pairingCode: () =>
    request<{ code: string; expires_at: string; ttl_seconds: number; addresses: string[] }>("/api/devices/pairing-codes", {
      method: "POST",
    }),
  listDevices: () => request<PairedPhone[]>("/api/devices"),
  unpairDevice: (id: string) => request<void>(`/api/devices/${id}`, { method: "DELETE" }),
  networkAddresses: () => request<{ addresses: string[]; api_port: number }>("/api/network"),
  transcribeLater: (id: string) => request<{ id: string; status: string }>(`/api/sessions/${id}/transcribe`, { method: "POST" }),

  search: (q: string, limit = 10) => request<SearchHit[]>(`/api/search?q=${encodeURIComponent(q)}&limit=${limit}`),

  listContacts: () => request<Contact[]>("/api/contacts"),
  deleteContact: (id: string) => request<void>(`/api/contacts/${id}`, { method: "DELETE" }),
  createContact: (contact: Pick<Contact, "name"> & Partial<Contact>) => request<Contact>("/api/contacts", json(contact)),
};
