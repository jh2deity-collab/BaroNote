// Rule-based digest of a transcript (on-device, no model): decisions, tasks and amounts, plus a task calendar file.
// Rules are simple Korean cues; they are meant as a starting point for review, not as a final summary.

import type { TranscriptLine } from "./transcript-store";

export interface DigestItem {
  text: string;
  /** Seconds from the start of the recording. */
  at: number;
}

export interface Digest {
  decisions: DigestItem[];
  tasks: DigestItem[];
  amounts: DigestItem[];
}

const DECISION = /(결정|하기로|확정|합의|정하|채택)/;
const TASK = /(해야|할\s*것|하겠습니다|하겠어요|준비|보내|요청|확인해|검토|진행하기로|부탁)/;
const AMOUNT = /\d[\d,.]*\s*(원|만원|억|달러|불|%|명|개|시간|분)/;
const MAX_PER_GROUP = 8;

function unique(items: DigestItem[]): DigestItem[] {
  const seen = new Set<string>();
  const out: DigestItem[] = [];
  for (const item of items) {
    const key = item.text.replace(/\s+/g, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
    if (out.length >= MAX_PER_GROUP) break;
  }
  return out;
}

export function digest(lines: TranscriptLine[]): Digest {
  const decisions: DigestItem[] = [];
  const tasks: DigestItem[] = [];
  const amounts: DigestItem[] = [];
  for (const line of lines) {
    const text = line.text.trim();
    if (!text) continue;
    const item = { text, at: line.at };
    if (DECISION.test(text)) decisions.push(item);
    if (TASK.test(text)) tasks.push(item);
    if (AMOUNT.test(text)) amounts.push(item);
  }
  return {
    decisions: unique(decisions),
    tasks: unique(tasks),
    amounts: unique(amounts),
  };
}

/** A calendar file (iCalendar) with the tasks as to-do items, for the phone's calendar app. */
export function tasksToIcs(title: string, tasks: DigestItem[], recordedAt: number): string {
  const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const escape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  const now = stamp(Date.now());
  const body = tasks.map((task, i) => {
    const when = stamp(recordedAt + task.at * 1000);
    return [
      "BEGIN:VTODO",
      `UID:baronote-${recordedAt}-${i}@baronote`,
      `DTSTAMP:${now}`,
      `CREATED:${when}`,
      `SUMMARY:${escape(task.text)}`,
      `DESCRIPTION:${escape(`${title} · ${Math.floor(task.at / 60)}분 ${Math.floor(task.at % 60)}초 지점`)}`,
      "STATUS:NEEDS-ACTION",
      "END:VTODO",
    ].join("\r\n");
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BaroNote//KO", "CALSCALE:GREGORIAN", ...body, "END:VCALENDAR", ""].join("\r\n");
}
