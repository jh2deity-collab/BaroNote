// Bridge to the native CallRecorder plugin (Android app only). In a browser every call here is a no-op.
// Finished call recordings are copied into the phone library (IndexedDB) and then removed natively.

import { Capacitor, registerPlugin } from "@capacitor/core";
import { formatRecorded } from "./phone-format";
import { phoneStore, type PendingRecording } from "./phone-store";

interface NativeCallFile {
  name: string;
  started_ms: number;
  duration_ms: number;
}

export interface SpeechEvent {
  text: string;
  final: boolean;
}

/** Recognizer state: listening, hearing, error (with a Korean reason) or stopped. */
export interface SpeechStatus {
  state: "listening" | "hearing" | "error" | "stopped";
  message: string;
}

/** What the native side last did, and whether a call or a recording is using the microphone now. */
export interface NativeStatus {
  running: boolean;
  permitted: boolean;
  inCall: boolean;
  recordingCall: boolean;
  recordingManual: boolean;
  lastEvent: string;
  lastError: string;
  lastAt: number;
}

/** Status for the diagnostic line in the phone app. Null in a browser. */
export async function readNativeStatus(): Promise<NativeStatus | null> {
  if (!isNativeApp()) return null;
  try {
    return await CallRecorder.status();
  } catch {
    return null;
  }
}

interface CallRecorderPlugin {
  speechStart(): Promise<void>;
  speechStop(): Promise<void>;
  addListener(
    eventName: "speechResult",
    listener: (event: SpeechEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  addListener(
    eventName: "speechStatus",
    listener: (event: SpeechStatus) => void,
  ): Promise<{ remove: () => Promise<void> }>;
  recordStart(): Promise<{ started_ms: number }>;
  recordStop(): Promise<{ name: string }>;
  requestMicrophone(): Promise<{ granted: boolean }>;
  openSettings(): Promise<void>;
  requestPermissions(): Promise<{ microphone: string; phone: string; notifications: string }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<NativeStatus>;
  list(): Promise<{ files: NativeCallFile[] }>;
  read(options: { name: string }): Promise<{ base64: string }>;
  remove(options: { name: string }): Promise<void>;
}

const CallRecorder = registerPlugin<CallRecorderPlugin>("CallRecorder");
const FLAG = "baronote.autoCall";

export const isNativeApp = () => Capacitor.isNativePlatform();
export const autoCallWanted = () => typeof window !== "undefined" && window.localStorage.getItem(FLAG) === "1";

/**
 * Microphone permission for the phone recorder. The browser engine inside the Android app cannot show this
 * prompt itself, so the app asks natively first; the browser recording then runs without a block.
 */
export async function ensureMicrophone(): Promise<"granted" | "denied" | "web"> {
  if (!isNativeApp()) return "web";
  const { granted } = await CallRecorder.requestMicrophone();
  return granted ? "granted" : "denied";
}

/** Opens this app's permission settings (used when the microphone was denied for good). */
export async function openAppSettings(): Promise<void> {
  if (isNativeApp()) await CallRecorder.openSettings();
}

/** Ask for permissions, then start listening for calls. Returns false if the user did not allow everything. */
export async function enableAutoCall(): Promise<boolean> {
  const granted = await CallRecorder.requestPermissions();
  if (granted.microphone !== "granted" || granted.phone !== "granted") return false;
  await CallRecorder.start();
  window.localStorage.setItem(FLAG, "1");
  return true;
}

export async function disableAutoCall(): Promise<void> {
  window.localStorage.removeItem(FLAG);
  await CallRecorder.stop();
}

/** Called when the app opens: if auto recording was on, make sure the listener is running again. */
export async function resumeAutoCall(): Promise<void> {
  if (!isNativeApp() || !autoCallWanted()) return;
  const state = await CallRecorder.status().catch(() => null);
  if (state && state.permitted && !state.running) await CallRecorder.start().catch(() => undefined);
}

const TITLES_KEY = "baronote.recTitles";

function saveTitle(startedMs: number, title: string) {
  const map = JSON.parse(window.localStorage.getItem(TITLES_KEY) ?? "{}") as Record<string, string>;
  map[String(startedMs)] = title;
  window.localStorage.setItem(TITLES_KEY, JSON.stringify(map));
}

function takeTitle(startedMs: number): string | undefined {
  const map = JSON.parse(window.localStorage.getItem(TITLES_KEY) ?? "{}") as Record<string, string>;
  const title = map[String(startedMs)];
  if (title !== undefined) {
    delete map[String(startedMs)];
    window.localStorage.setItem(TITLES_KEY, JSON.stringify(map));
  }
  return title;
}

/**
 * Manual recording with the native recorder (Android app). The WebView's MediaRecorder is not available on
 * every Android WebView, so the app records natively and the file lands in the same library.
 */
export async function startNativeRecording(title: string): Promise<number> {
  const { started_ms } = await CallRecorder.recordStart();
  if (title) saveTitle(started_ms, title);
  return started_ms;
}

/**
 * Live transcription with the native speech recognizer (Android app). Partial results arrive while speaking;
 * final results when a phrase ends. Returns a function that stops it.
 */
export async function startNativeSpeech(
  onEvent: (event: SpeechEvent) => void,
  onStatus: (event: SpeechStatus) => void,
): Promise<() => Promise<void>> {
  const results = await CallRecorder.addListener("speechResult", onEvent);
  const statuses = await CallRecorder.addListener("speechStatus", onStatus);
  try {
    await CallRecorder.speechStart();
  } catch (e) {
    await results.remove();
    await statuses.remove();
    throw e;
  }
  return async () => {
    await results.remove();
    await statuses.remove();
    await CallRecorder.speechStop().catch(() => undefined);
  };
}

export async function stopNativeRecording(): Promise<void> {
  await CallRecorder.recordStop();
  await importCallRecordings();
}

/** Move finished recordings (automatic call and manual) into the phone library. Returns how many were imported. */
export async function importCallRecordings(): Promise<number> {
  if (!isNativeApp()) return 0;
  const { files } = await CallRecorder.list();
  let imported = 0;
  for (const file of files) {
    const clientRef = file.name;
    const isCall = file.name.startsWith("call-");
    if (!(await phoneStore.get(clientRef))) {
      const { base64 } = await CallRecorder.read({ name: file.name });
      const recordedAt = new Date(file.started_ms).toISOString();
      const title = takeTitle(file.started_ms) ?? `${isCall ? "통화 녹음" : "이동 녹음"} ${formatRecorded(recordedAt)}`;
      const item: PendingRecording = {
        client_ref: clientRef,
        title,
        recorded_at: recordedAt,
        duration_sec: Math.round(file.duration_ms / 100) / 10,
        filename: "call.m4a",
        blob: base64ToBlob(base64, "audio/mp4"),
      };
      await phoneStore.put(item);
      imported += 1;
    }
    // Remove the native copy only after the library holds it.
    await CallRecorder.remove({ name: file.name }).catch(() => undefined);
  }
  return imported;
}

function base64ToBlob(base64: string, type: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}
