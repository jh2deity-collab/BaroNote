// Bridge to the native CallRecorder plugin (Android app only). In a browser every call here is a no-op.
// The recordings on the device are the source of truth: the library lists them, plays them and transcribes them.

import { Capacitor, registerPlugin } from "@capacitor/core";

export interface SpeechEvent {
  text: string;
  final: boolean;
  /** Seconds from the start of the recording (final results). */
  at?: number;
}

/** Recognizer state: listening, hearing, error (with a Korean reason) or stopped. */
export interface SpeechStatus {
  state: "listening" | "hearing" | "error" | "stopped";
  message: string;
}

export interface TranscriptResultLine {
  text: string;
  at: number;
}

/** What the native side last did, and whether a call or a recording is using the microphone now. */
export interface NativeStatus {
  running: boolean;
  permitted: boolean;
  inCall: boolean;
  recordingCall: boolean;
  recordingManual: boolean;
  modelInstalled: boolean;
  /** Last transcription speed in times real time (0 = none yet). */
  engineSpeed?: number;
  engineLoadMs?: number;
  lastEvent: string;
  lastError: string;
  lastAt: number;
}

/** A recording on the device. */
export interface NativeRecording {
  name: string;
  startedAt: number;
  durationSec: number;
  source: "call" | "manual";
  title?: string;
}

type Listener<T> = (event: T) => void;
type Handle = { remove: () => Promise<void> };

interface CallRecorderPlugin {
  requestMicrophone(): Promise<{ granted: boolean }>;
  openSettings(): Promise<void>;
  requestPermissions(): Promise<{ microphone: string; phone: string; notifications: string }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<NativeStatus>;
  list(): Promise<{ files: { name: string; started_ms: number; duration_ms: number }[] }>;
  read(options: { name: string }): Promise<{ base64: string }>;
  remove(options: { name: string }): Promise<void>;
  importBegin(options: { ext: string }): Promise<{ id: string }>;
  importChunk(options: { id: string; base64: string }): Promise<void>;
  importEnd(options: { id: string; ext: string; startedMs: number; durationMs: number }): Promise<{ name: string; started_ms: number }>;
  recordStart(): Promise<{ started_ms: number; transcribing: boolean }>;
  recordStop(): Promise<{ name: string }>;
  modelStatus(): Promise<{ installed: boolean }>;
  installModel(): Promise<{ installed: boolean }>;
  transcribeFile(options: { name: string }): Promise<{ lines: TranscriptResultLine[] }>;
  addListener(eventName: "speechResult", listener: Listener<SpeechEvent>): Promise<Handle>;
  addListener(eventName: "speechStatus", listener: Listener<SpeechStatus>): Promise<Handle>;
  addListener(eventName: "modelProgress", listener: Listener<{ percent: number }>): Promise<Handle>;
  addListener(eventName: "fileProgress", listener: Listener<{ name: string; percent: number }>): Promise<Handle>;
}

const CallRecorder = registerPlugin<CallRecorderPlugin>("CallRecorder");
const FLAG = "baronote.autoCall";
const TITLES_KEY = "baronote.recTitles";

export const isNativeApp = () => Capacitor.isNativePlatform();
export const autoCallWanted = () => typeof window !== "undefined" && window.localStorage.getItem(FLAG) === "1";

/* ---- titles typed before a recording (kept by start time) ---------- */

function readTitles(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(TITLES_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

function writeTitle(startedMs: number, title: string | null) {
  const map = readTitles();
  if (title) map[String(startedMs)] = title;
  else delete map[String(startedMs)];
  window.localStorage.setItem(TITLES_KEY, JSON.stringify(map));
}

/* ---- automatic call recording ---------------------------------------- */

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

/* ---- microphone permission ------------------------------------------- */

/**
 * Microphone permission for the phone recorder. The browser engine inside the Android app cannot show this
 * prompt itself, so the app asks natively first.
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

/** Status for the diagnostic line in the phone app. Null in a browser. */
export async function readNativeStatus(): Promise<NativeStatus | null> {
  if (!isNativeApp()) return null;
  try {
    return await CallRecorder.status();
  } catch {
    return null;
  }
}

/* ---- manual recording with live transcription ------------------------ */

const handles: Handle[] = [];

/**
 * Starts a manual recording. The native side saves the microphone to a file and, when the Korean model is
 * installed, sends live results through the handlers. Returns the start time (ms).
 */
export async function startNativeRecording(
  title: string,
  handlers: { onResult: Listener<SpeechEvent>; onStatus: Listener<SpeechStatus> },
): Promise<{ startedAt: number; transcribing: boolean }> {
  await stopListeners();
  handles.push(await CallRecorder.addListener("speechResult", handlers.onResult));
  handles.push(await CallRecorder.addListener("speechStatus", handlers.onStatus));
  try {
    const { started_ms, transcribing } = await CallRecorder.recordStart();
    writeTitle(started_ms, title || null);
    return { startedAt: started_ms, transcribing };
  } catch (e) {
    await stopListeners();
    throw e;
  }
}

/** Stops the manual recording and returns the file name. */
export async function stopNativeRecording(): Promise<string> {
  try {
    const { name } = await CallRecorder.recordStop();
    return name;
  } finally {
    await stopListeners();
  }
}

async function stopListeners() {
  while (handles.length) {
    await handles.pop()?.remove().catch(() => undefined);
  }
}

/* ---- the recordings on the device ------------------------------------- */

/** Every recording on the device, newest first. */
export async function listNativeRecordings(): Promise<NativeRecording[]> {
  if (!isNativeApp()) return [];
  const { files } = await CallRecorder.list();
  const titles = readTitles();
  return files
    .map((f) => ({
      name: f.name,
      startedAt: f.started_ms,
      durationSec: Math.round(f.duration_ms / 100) / 10,
      source: f.name.startsWith("call-") ? ("call" as const) : ("manual" as const),
      title: titles[String(f.started_ms)],
    }))
    .sort((a, b) => b.startedAt - a.startedAt);
}

/** Reads a recording for playback. */
const MIME: Record<string, string> = {
  wav: "audio/wav",
  mp3: "audio/mpeg",
  aac: "audio/aac",
  ogg: "audio/ogg",
  "3gp": "audio/3gpp",
  amr: "audio/amr",
  m4a: "audio/mp4",
};

export async function readNativeAudio(name: string): Promise<Blob> {
  const { base64 } = await CallRecorder.read({ name });
  const type = MIME[name.split(".").pop()?.toLowerCase() ?? ""] ?? "audio/mp4";
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

export async function removeNativeRecording(name: string, startedAt: number): Promise<void> {
  await CallRecorder.remove({ name });
  writeTitle(startedAt, null);
}

/* ---- on-device Korean speech model ------------------------------------ */

export async function engineInstalled(): Promise<boolean> {
  if (!isNativeApp()) return false;
  const { installed } = await CallRecorder.modelStatus().catch(() => ({ installed: false }));
  return installed;
}

/** Downloads the Korean model once. Resolves when it is installed. */
export async function installEngine(onProgress: (percent: number) => void): Promise<void> {
  const handle = await CallRecorder.addListener("modelProgress", (e) => onProgress(e.percent));
  try {
    await CallRecorder.installModel();
  } finally {
    await handle.remove();
  }
}

/** Transcribes a saved recording on the device. */
export async function transcribeNativeFile(name: string, onProgress: (percent: number) => void): Promise<TranscriptResultLine[]> {
  const handle = await CallRecorder.addListener("fileProgress", (e) => {
    if (e.name === name) onProgress(e.percent);
  });
  try {
    const { lines } = await CallRecorder.transcribeFile({ name });
    return lines;
  } finally {
    await handle.remove();
  }
}

/** Formats the app can import and transcribe (the phone's own call recorder usually saves m4a). */
export const IMPORT_EXTENSIONS = ["m4a", "mp3", "aac", "wav", "ogg", "3gp", "amr"];

/**
 * Imports an audio file (for example a call recorded with the phone's built-in call recorder) into the device
 * library, in chunks, so large files do not have to fit in one bridge message. Resolves with the file's name.
 */
export async function importNativeFile(file: File, durationSec: number, title: string, onProgress: (percent: number) => void): Promise<string> {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!IMPORT_EXTENSIONS.includes(ext)) throw new Error("지원하지 않는 형식입니다. (m4a, mp3, aac, wav, ogg, 3gp, amr)");
  const { id } = await CallRecorder.importBegin({ ext });
  const CHUNK = 256 * 1024;
  for (let offset = 0; offset < file.size; offset += CHUNK) {
    const bytes = new Uint8Array(await file.slice(offset, offset + CHUNK).arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    await CallRecorder.importChunk({ id, base64: btoa(binary) });
    onProgress(Math.min(99, Math.round(((offset + CHUNK) / file.size) * 100)));
  }
  const startedMs = file.lastModified || Date.now();
  const { name, started_ms } = await CallRecorder.importEnd({
    id,
    ext,
    startedMs,
    durationMs: Math.round(durationSec * 1000),
  });
  writeTitle(started_ms, title);
  onProgress(100);
  return name;
}
