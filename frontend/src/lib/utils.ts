import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const dateFmt = new Intl.DateTimeFormat("ko-KR", { month: "short", day: "numeric", weekday: "short" });
const timeFmt = new Intl.DateTimeFormat("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });

/**
 * Parse a timestamp from the API. The server stores UTC and sends it without a zone marker
 * ("2026-12-01T01:28:00"); JavaScript would read that as local time, shifting every value by the UTC offset.
 * A string without an explicit offset is therefore treated as UTC.
 */
export function parseApiDate(iso: string): Date {
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso);
  return new Date(hasZone ? iso : `${iso}Z`);
}

/** "11월 24일 (화) 14:00" style, from an API timestamp (UTC) or an ISO string with an offset. */
export function formatWhen(iso: string): string {
  const d = parseApiDate(iso);
  return `${dateFmt.format(d)} ${timeFmt.format(d)}`;
}

export function formatDate(iso: string): string {
  return dateFmt.format(parseApiDate(iso));
}

export function formatClock(totalSeconds: number): string {
  const s = Math.floor(totalSeconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Keywords worth highlighting live (견적, 미팅, 납기 …). */
export const INTENT_KEYWORDS = ["견적", "가격", "단가", "계약", "미팅", "회의", "면접", "일정", "납기", "메일", "보내", "결정", "확정"];
