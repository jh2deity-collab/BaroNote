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

interface CallRecorderPlugin {
  requestMicrophone(): Promise<{ granted: boolean }>;
  openSettings(): Promise<void>;
  requestPermissions(): Promise<{ microphone: string; phone: string; notifications: string }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<{ running: boolean; permitted: boolean }>;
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

/** Move finished call recordings into the phone library. Returns how many were imported. */
export async function importCallRecordings(): Promise<number> {
  if (!isNativeApp()) return 0;
  const { files } = await CallRecorder.list();
  let imported = 0;
  for (const file of files) {
    const clientRef = `call-${file.name}`;
    if (!(await phoneStore.get(clientRef))) {
      const { base64 } = await CallRecorder.read({ name: file.name });
      const recordedAt = new Date(file.started_ms).toISOString();
      const item: PendingRecording = {
        client_ref: clientRef,
        title: `통화 녹음 ${formatRecorded(recordedAt)}`,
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
