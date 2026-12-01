"""Pydantic v2 schemas: LLM structured-output contract + public API models."""

from __future__ import annotations

from datetime import datetime
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

Priority = Literal["low", "medium", "high"]
ActionKind = Literal["task", "email", "call", "meeting", "quotation"]


class _ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# --------------------------------------------------------------------------- #
# LLM structured-output contract. Every field is required (no defaults) so the
# schema is compatible with OpenAI strict Structured Outputs.
# --------------------------------------------------------------------------- #
class LLMActionItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Concrete follow-up, max 120 chars, in the transcript language")
    kind: ActionKind
    assignee: Optional[str] = Field(description="Owner name, or null if unclear")
    due_date: Optional[str] = Field(description="YYYY-MM-DD, or null")
    priority: Priority


class LLMCalendarEvent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str
    start_iso: str = Field(description="ISO 8601 with offset, e.g. 2026-12-08T14:00:00+09:00")
    end_iso: str = Field(description="ISO 8601 with offset")
    location: Optional[str]


class AgentAnalysis(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(description="Concise session title, max 80 chars")
    three_line_summary: list[str] = Field(description="Exactly 3 crisp lines: core conclusion first")
    decisions: list[str] = Field(description="Confirmed agreements or facts only")
    action_items: list[LLMActionItem]
    calendar_events: list[LLMCalendarEvent]
    tags: list[str] = Field(description="1-5 short topic tags")


# --------------------------------------------------------------------------- #
# Public API models
# --------------------------------------------------------------------------- #
class SegmentIn(BaseModel):
    speaker_label: str = "Speaker A"
    speaker_name: str | None = None
    start_sec: float = 0.0
    end_sec: float = 0.0
    text: str = Field(min_length=1, max_length=4000)


class SegmentOut(_ORM):
    id: int
    idx: int
    speaker_label: str
    speaker_name: str | None
    start_sec: float
    end_sec: float
    text: str


class ActionItemOut(_ORM):
    id: str
    title: str
    kind: str
    assignee: str | None
    due_date: str | None
    priority: str
    status: str


class CalendarEventOut(_ORM):
    id: str
    title: str
    start_iso: str
    end_iso: str
    location: str | None
    status: str


class SessionCreate(BaseModel):
    title: str = Field(default="새 세션", max_length=200)
    participants: list[str] = Field(default_factory=list)
    source: Literal["live", "upload", "paste"] = "live"


class SessionUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    participants: list[str] | None = None


class SessionSummary(BaseModel):
    id: str
    title: str
    status: str
    source: str
    created_at: datetime
    duration_seconds: float
    participants: list[str]
    tags: list[str]
    headline: str | None = None
    segment_count: int = 0
    pending_actions: int = 0
    pending_events: int = 0


class PreviousContext(BaseModel):
    contact: str
    session_id: str
    title: str
    created_at: datetime
    summary_line: str | None
    open_items: list[str]


class SessionDetail(SessionSummary):
    summary: dict | None = None
    segments: list[SegmentOut] = []
    action_items: list[ActionItemOut] = []
    calendar_events: list[CalendarEventOut] = []
    previous_context: PreviousContext | None = None


class StatusUpdate(BaseModel):
    status: Literal["suggested", "approved", "done", "dismissed"]


class SpeakerMap(BaseModel):
    mapping: dict[str, str]


class ContactIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    organization: str | None = None
    role: str | None = None
    email: str | None = None


class ContactOut(_ORM):
    id: str
    name: str
    organization: str | None
    role: str | None
    email: str | None


class SearchHit(BaseModel):
    session_id: str
    title: str
    created_at: datetime
    snippet: str
    score: float


class AgendaEvent(BaseModel):
    id: str
    session_id: str
    session_title: str
    title: str
    start_iso: str
    end_iso: str
    location: str | None


class AgendaTask(BaseModel):
    id: str
    session_id: str
    session_title: str
    title: str
    kind: str
    assignee: str | None
    due_date: str | None
    priority: str
    status: str
