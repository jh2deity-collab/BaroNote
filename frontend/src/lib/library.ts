// One shape for everything in "내 녹음": recordings on the device (Android app) and earlier browser recordings.

import type { NativeRecording } from "./call-recorder";
import { formatRecorded } from "./phone-format";
import type { PendingRecording } from "./phone-store";

export interface LibraryItem {
  id: string;
  /** Start time in ms. Also the key of the transcript. */
  startedAt: number;
  title: string;
  durationSec: number;
  source: "call" | "manual" | "legacy";
  /** Set for recordings on the device: they can be played, transcribed and deleted there. */
  nativeName?: string;
  /** Set for earlier browser recordings kept in the phone's storage. */
  stored?: PendingRecording;
}

export function fromNative(r: NativeRecording): LibraryItem {
  const title =
    r.title ?? (r.source === "call" ? `통화 녹음 ${formatRecorded(new Date(r.startedAt).toISOString())}` : `이동 녹음 ${formatRecorded(new Date(r.startedAt).toISOString())}`);
  return {
    id: r.name,
    startedAt: r.startedAt,
    title,
    durationSec: r.durationSec,
    source: r.source,
    nativeName: r.name,
  };
}

export function fromStored(p: PendingRecording): LibraryItem {
  return {
    id: p.client_ref,
    startedAt: new Date(p.recorded_at).getTime(),
    title: p.title,
    durationSec: p.duration_sec,
    source: "legacy",
    stored: p,
  };
}

/** Changes only when something the list shows changes, so polling does not restart playback. */
export function librarySignature(items: LibraryItem[]): string {
  return items.map((i) => `${i.id}|${i.title}|${i.durationSec}`).join("||");
}
