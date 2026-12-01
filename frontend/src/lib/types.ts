// Mirrors backend/app/schemas.py. Keep in sync when the API changes.

export interface Segment {
  id: number;
  idx: number;
  speaker_label: string;
  speaker_name: string | null;
  start_sec: number;
  end_sec: number;
  text: string;
}

export interface ActionItem {
  id: string;
  title: string;
  kind: "task" | "email" | "call" | "meeting" | "quotation" | string;
  assignee: string | null;
  due_date: string | null;
  priority: "low" | "medium" | "high" | string;
  status: "suggested" | "approved" | "done" | "dismissed" | string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  start_iso: string;
  end_iso: string;
  location: string | null;
  status: "suggested" | "approved" | "dismissed" | string;
}

export interface PreviousContext {
  contact: string;
  session_id: string;
  title: string;
  created_at: string;
  summary_line: string | null;
  open_items: string[];
}

export interface SessionSummary {
  id: string;
  title: string;
  status: "recording" | "transcribed" | "ready" | string;
  source: "live" | "upload" | "paste" | string;
  created_at: string;
  duration_seconds: number;
  participants: string[];
  tags: string[];
  headline: string | null;
  segment_count: number;
  pending_actions: number;
  pending_events: number;
}

export interface SessionDetail extends SessionSummary {
  summary: {
    three_line_summary: string[];
    decisions: string[];
    engine: string;
    analyzed_at: string;
  } | null;
  segments: Segment[];
  action_items: ActionItem[];
  calendar_events: CalendarEvent[];
  previous_context: PreviousContext | null;
}

export interface SearchHit {
  session_id: string;
  title: string;
  created_at: string;
  snippet: string;
  score: number;
}

export interface Contact {
  id: string;
  name: string;
  organization: string | null;
  role: string | null;
  email: string | null;
}

export interface AgendaEvent {
  id: string;
  session_id: string;
  session_title: string;
  title: string;
  start_iso: string;
  end_iso: string;
  location: string | null;
}

export interface AgendaTask {
  id: string;
  session_id: string;
  session_title: string;
  title: string;
  kind: string;
  assignee: string | null;
  due_date: string | null;
  priority: string;
  status: string;
}

export interface Health {
  status: string;
  /** cloud: Deepgram + OpenAI · hybrid: one of them · offline: neither (works with no keys) */
  mode: "cloud" | "hybrid" | "offline";
  deepgram_configured: boolean;
  openai_configured: boolean;
  live_engine: "deepgram" | "browser";
  analysis_engine: "openai" | "local-rules";
  file_transcription: boolean;
}

/** Messages exchanged on /ws/live/{id}. */
export type LiveServerMessage =
  | { type: "ready" }
  | { type: "interim" | "final"; speaker: string; start_sec: number; end_sec: number; text: string }
  | { type: "closed"; segments: number }
  | { type: "error"; message: string };

export interface PairedPhone {
  id: string;
  name: string;
  created_at: string;
  last_seen_at: string | null;
}
