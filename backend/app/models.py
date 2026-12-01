from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import JSON, Float, ForeignKey, Integer, LargeBinary, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship


def new_id() -> str:
    return uuid.uuid4().hex


def utcnow() -> datetime:
    # Naive UTC: SQLite drops tzinfo, so we keep one convention everywhere.
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Base(DeclarativeBase):
    pass


class Contact(Base):
    __tablename__ = "contacts"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(100), unique=True, index=True)
    organization: Mapped[str | None] = mapped_column(String(120), default=None)
    role: Mapped[str | None] = mapped_column(String(120), default=None)
    email: Mapped[str | None] = mapped_column(String(200), default=None)


class Session(Base):
    """One recorded or uploaded call / meeting."""

    __tablename__ = "sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    title: Mapped[str] = mapped_column(String(200), default="새 세션")
    status: Mapped[str] = mapped_column(String(20), default="recording", index=True)  # recording | transcribed | ready
    source: Mapped[str] = mapped_column(String(20), default="live")  # live | upload | paste
    created_at: Mapped[datetime] = mapped_column(default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(default=utcnow, onupdate=utcnow)
    duration_seconds: Mapped[float] = mapped_column(Float, default=0.0)
    participants: Mapped[list[str]] = mapped_column(JSON, default=lambda: [])
    tags: Mapped[list[str]] = mapped_column(JSON, default=lambda: [])
    summary: Mapped[dict | None] = mapped_column(JSON, default=None)
    # Legacy JSON embedding (read only, migrated to embedding_blob at startup). Kept so old rows stay valid.
    embedding: Mapped[list[float] | None] = mapped_column(JSON, default=None)
    # Compact float32 embedding: 512 values = 2 KB, decoded in microseconds (JSON decoding was the search bottleneck).
    embedding_blob: Mapped[bytes | None] = mapped_column(LargeBinary, default=None)
    audio_filename: Mapped[str | None] = mapped_column(String(255), default=None)
    # Client-generated id for mobile uploads, so a retried upload never creates a second session.
    client_ref: Mapped[str | None] = mapped_column(String(64), default=None, unique=True)

    segments: Mapped[list[TranscriptSegment]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="TranscriptSegment.idx"
    )
    action_items: Mapped[list[ActionItem]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="ActionItem.created_at"
    )
    calendar_events: Mapped[list[CalendarEvent]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="CalendarEvent.start_iso"
    )


class TranscriptSegment(Base):
    __tablename__ = "transcript_segments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"), index=True)
    idx: Mapped[int] = mapped_column(Integer)
    speaker_label: Mapped[str] = mapped_column(String(20), default="Speaker A")
    speaker_name: Mapped[str | None] = mapped_column(String(100), default=None)
    start_sec: Mapped[float] = mapped_column(Float, default=0.0)
    end_sec: Mapped[float] = mapped_column(Float, default=0.0)
    text: Mapped[str] = mapped_column(Text)

    session: Mapped[Session] = relationship(back_populates="segments")


class ActionItem(Base):
    __tablename__ = "action_items"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(20), default="task")  # task | email | call | meeting | quotation
    assignee: Mapped[str | None] = mapped_column(String(100), default=None)
    due_date: Mapped[str | None] = mapped_column(String(10), default=None)  # YYYY-MM-DD
    priority: Mapped[str] = mapped_column(String(10), default="medium")  # low | medium | high
    status: Mapped[str] = mapped_column(String(20), default="suggested")  # suggested | approved | done | dismissed
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    session: Mapped[Session] = relationship(back_populates="action_items")


class CalendarEvent(Base):
    __tablename__ = "calendar_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    session_id: Mapped[str] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    start_iso: Mapped[str] = mapped_column(String(40))
    end_iso: Mapped[str] = mapped_column(String(40))
    location: Mapped[str | None] = mapped_column(String(200), default=None)
    status: Mapped[str] = mapped_column(String(20), default="suggested")  # suggested | approved | dismissed
    created_at: Mapped[datetime] = mapped_column(default=utcnow)

    session: Mapped[Session] = relationship(back_populates="calendar_events")


class Device(Base):
    """A paired phone. Only a hash of its bearer token is stored."""

    __tablename__ = "devices"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    name: Mapped[str] = mapped_column(String(100))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(default=utcnow)
    last_seen_at: Mapped[datetime | None] = mapped_column(default=None)


class PairingCode(Base):
    """A short-lived 6-digit code the phone types in once to pair. Locked after too many wrong attempts."""

    __tablename__ = "pairing_codes"

    code: Mapped[str] = mapped_column(String(6), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(default=utcnow, index=True)
    expires_at: Mapped[datetime] = mapped_column()
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    used: Mapped[bool] = mapped_column(default=False)

