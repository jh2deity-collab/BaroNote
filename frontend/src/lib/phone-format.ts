import type { PendingRecording } from "./phone-store";

export const formatRecorded = (iso: string) =>
  new Date(iso).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

export const formatTotal = (sec: number) => {
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
};

// Only the fields the list shows. Used to skip re-renders (and restart playback) on every poll.
export const signature = (items: PendingRecording[]) =>
  items.map((i) => `${i.client_ref}:${i.uploaded_at ?? ""}:${i.last_error ?? ""}`).join("|");

export function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID().replace(/-/g, "");
  return Array.from({ length: 4 }, () => Math.random().toString(16).slice(2, 10)).join("").slice(0, 32).padEnd(32, "0");
}
