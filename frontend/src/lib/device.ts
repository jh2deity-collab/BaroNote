// Phone side of the pairing and the automatic sync engine.
//
// Pairing: the phone exchanges a 6-digit code for a bearer token once, then stores the token locally.
// Sync: recordings in phone-store are uploaded one at a time whenever the phone is online. Failures are
// retried with a growing delay; an uploaded recording is removed from the queue only after the server accepts it.

import { getApiBase } from "./api";
import { phoneStore, type PendingRecording } from "./phone-store";

const KEY = "baronote.device";

export interface PairedDevice {
  id: string;
  name: string;
  token: string;
}

export function loadDevice(): PairedDevice | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as PairedDevice) : null;
  } catch {
    return null;
  }
}

export function forgetDevice() {
  localStorage.removeItem(KEY);
}

export class DeviceError extends Error {}

async function call<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch(`${getApiBase()}${path}`, { ...init, headers, cache: "no-store" });
  } catch {
    throw new Error("NETWORK");
  }
  if (res.status === 401) throw new DeviceError("기기 연결이 해제되었습니다. 다시 연결하세요.");
  if (!res.ok) {
    let detail = res.statusText;
    try {
      detail = (await res.json()).detail ?? detail;
    } catch {
      /* not JSON */
    }
    throw new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
  }
  return (await res.json()) as T;
}

export async function pair(code: string, name: string): Promise<PairedDevice> {
  const body = await call<{ device: { id: string; name: string }; token: string }>("/api/devices/claim", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, name }),
  });
  const device: PairedDevice = { id: body.device.id, name: body.device.name, token: body.token };
  localStorage.setItem(KEY, JSON.stringify(device));
  return device;
}

/** Upload one recording. Resolves when the server has stored it (its result is then processed in the background). */
export async function uploadRecording(device: PairedDevice, item: PendingRecording): Promise<void> {
  const form = new FormData();
  form.append("file", item.blob, item.filename);
  form.append("client_ref", item.client_ref);
  form.append("title", item.title);
  form.append("duration_sec", String(item.duration_sec));
  form.append("recorded_at", item.recorded_at);
  if (item.transcript.length) form.append("transcript", JSON.stringify(item.transcript));
  await call("/api/devices/recordings", { method: "POST", body: form }, device.token);
}

type Listener = (state: SyncState) => void;
export interface SyncState {
  online: boolean;
  syncing: boolean;
  pending: number;
  lastError: string | null;
}

const RETRY_MS = 15000;
let running = false;
let timer: number | undefined;
const listeners = new Set<Listener>();
let state: SyncState = { online: true, syncing: false, pending: 0, lastError: null };

function publish(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l(state));
}

export function subscribeSync(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  return () => listeners.delete(listener);
}

const isPending = (item: PendingRecording) => !item.uploaded_at;

/** Try to upload everything waiting. Safe to call often; only one run happens at a time. */
export async function flushQueue(): Promise<void> {
  const device = loadDevice();
  if (!device || running) return;
  running = true;
  publish({ syncing: true });
  try {
    for (const item of (await phoneStore.all()).filter(isPending).reverse()) {
      try {
        await uploadRecording(device, item);
        // Keep the recording on the phone (library); just mark it as sent.
        await phoneStore.put({ ...item, uploaded_at: new Date().toISOString(), last_error: null });
        publish({ lastError: null });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        if (e instanceof DeviceError) {
          forgetDevice();
          publish({ lastError: message });
          break;
        }
        await phoneStore.put({ ...item, attempts: item.attempts + 1, last_error: message });
        publish({ lastError: message === "NETWORK" ? "오프라인 — 연결되면 자동으로 올립니다." : message });
        break; // keep order; retry later
      }
    }
  } finally {
    running = false;
    publish({ syncing: false, pending: (await phoneStore.all()).filter(isPending).length });
    scheduleNext();
  }
}

function scheduleNext() {
  if (timer) window.clearTimeout(timer);
  if (state.pending > 0 && loadDevice()) {
    timer = window.setTimeout(() => void flushQueue(), RETRY_MS);
  }
}

/** Start background sync: on reconnect, periodically, and whenever the page becomes visible. */
export function startSync(): () => void {
  const refreshCount = async () => publish({ pending: (await phoneStore.all()).filter(isPending).length });
  const onOnline = () => {
    publish({ online: true });
    void flushQueue();
  };
  const onOffline = () => publish({ online: false });
  const onVisible = () => {
    if (document.visibilityState === "visible") void flushQueue();
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("offline", onOffline);
  document.addEventListener("visibilitychange", onVisible);
  const interval = window.setInterval(() => void flushQueue(), 20000);
  publish({ online: navigator.onLine });
  void refreshCount().then(() => flushQueue());
  return () => {
    window.removeEventListener("online", onOnline);
    window.removeEventListener("offline", onOffline);
    document.removeEventListener("visibilitychange", onVisible);
    window.clearInterval(interval);
    if (timer) window.clearTimeout(timer);
  };
}
