import type { SessionDetail } from "./types";
import { formatClock, formatWhen } from "./utils";

/** Render a session as a shareable Markdown document (summary, decisions, actions, transcript). */
export function buildMarkdown(session: SessionDetail): string {
  const lines: string[] = [];
  lines.push(`# ${session.title}`, "");
  lines.push(`- **일시**: ${formatWhen(session.created_at)}`);
  if (session.participants.length) lines.push(`- **참여자**: ${session.participants.join(", ")}`);
  lines.push(`- **길이**: ${formatClock(session.duration_seconds)}`);
  if (session.tags.length) lines.push(`- **태그**: ${session.tags.map((t) => `#${t}`).join(" ")}`);
  lines.push("");

  if (session.summary) {
    lines.push("## 핵심 요약", "");
    session.summary.three_line_summary.forEach((l, i) => lines.push(`${i + 1}. ${l}`));
    lines.push("");
    if (session.summary.decisions.length) {
      lines.push("## 결정 사항", "");
      session.summary.decisions.forEach((d) => lines.push(`- ${d}`));
      lines.push("");
    }
  }

  const actions = session.action_items.filter((a) => a.status !== "dismissed");
  if (actions.length) {
    lines.push("## 액션 아이템", "");
    actions.forEach((a) => {
      const meta = [a.assignee && `담당 ${a.assignee}`, a.due_date && `마감 ${a.due_date}`].filter(Boolean).join(" · ");
      lines.push(`- [${a.status === "approved" || a.status === "done" ? "x" : " "}] ${a.title}${meta ? ` _(${meta})_` : ""}`);
    });
    lines.push("");
  }

  const events = session.calendar_events.filter((e) => e.status !== "dismissed");
  if (events.length) {
    lines.push("## 일정", "");
    events.forEach((e) => lines.push(`- ${formatWhen(e.start_iso)} · ${e.title}${e.location ? ` @ ${e.location}` : ""}`));
    lines.push("");
  }

  if (session.segments.length) {
    lines.push("## 전체 녹취", "");
    session.segments.forEach((s) => {
      lines.push(`**[${formatClock(s.start_sec)}] ${s.speaker_name ?? s.speaker_label}**: ${s.text}`, "");
    });
  }
  return lines.join("\n");
}

export function downloadText(filename: string, text: string, mime = "text/markdown;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
