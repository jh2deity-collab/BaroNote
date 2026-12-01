"""Recording, upload and analysis endpoints."""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import String, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer, selectinload

from app.config import get_settings
from app.db import get_db
from app.models import ActionItem, CalendarEvent, Session, TranscriptSegment
from app.schemas import (
    ActionItemOut,
    CalendarEventOut,
    PreviousContext,
    SegmentIn,
    SegmentOut,
    SessionCreate,
    SessionDetail,
    SessionSummary,
    SessionUpdate,
    SpeakerMap,
)
from app.services.analysis import load_session, run_analysis
from app.services.stt_service import ALLOWED_EXTENSIONS, Turn, transcribe_file

router = APIRouter(prefix="/api/sessions", tags=["sessions"])
MAX_UPLOAD_BYTES = 200 * 1024 * 1024


def headline_of(summary: dict | None) -> str | None:
    lines = (summary or {}).get("three_line_summary") or []
    return lines[0] if lines else None


def to_summary(
    s: Session,
    segment_count: int | None = None,
    pending_actions: int | None = None,
    pending_events: int | None = None,
) -> SessionSummary:
    """Build the list/header model. Counts may be passed in (lists use grouped queries); otherwise read from loaded rows."""
    return SessionSummary(
        id=s.id,
        title=s.title,
        status=s.status,
        source=s.source,
        created_at=s.created_at,
        duration_seconds=s.duration_seconds or 0.0,
        participants=list(s.participants or []),
        tags=list(s.tags or []),
        headline=headline_of(s.summary),
        segment_count=segment_count if segment_count is not None else len(s.segments),
        pending_actions=pending_actions if pending_actions is not None else sum(1 for a in s.action_items if a.status == "suggested"),
        pending_events=pending_events if pending_events is not None else sum(1 for e in s.calendar_events if e.status == "suggested"),
    )


async def previous_context(db: AsyncSession, s: Session) -> PreviousContext | None:
    """Most recent earlier session that shares a participant with this one (filtered in SQL)."""
    if not s.participants:
        return None
    # participants is stored as JSON text; non-ASCII names are escaped there, so match the same encoding.
    name_match = or_(*[cast(Session.participants, String).contains(json.dumps(name), autoescape=True) for name in s.participants])
    row = (
        await db.execute(
            select(Session.id, Session.title, Session.created_at, Session.summary, Session.participants)
            .where(Session.id != s.id, Session.created_at < s.created_at, name_match)
            .order_by(Session.created_at.desc())
            .limit(1)
        )
    ).first()
    if row is None:
        return None
    contact = next((name for name in s.participants if name in (row.participants or [])), s.participants[0])
    open_items = (
        await db.scalars(
            select(ActionItem.title)
            .where(ActionItem.session_id == row.id, ActionItem.status.in_(["suggested", "approved"]))
            .order_by(ActionItem.created_at)
            .limit(5)
        )
    ).all()
    lines = (row.summary or {}).get("three_line_summary") or []
    return PreviousContext(
        contact=contact,
        session_id=row.id,
        title=row.title,
        created_at=row.created_at,
        summary_line=lines[0] if lines else None,
        open_items=list(open_items),
    )


async def to_detail(db: AsyncSession, s: Session) -> SessionDetail:
    return SessionDetail(
        **to_summary(s).model_dump(),
        summary=s.summary,
        segments=[SegmentOut.model_validate(x) for x in s.segments],
        action_items=[ActionItemOut.model_validate(x) for x in s.action_items],
        calendar_events=[CalendarEventOut.model_validate(x) for x in s.calendar_events],
        previous_context=await previous_context(db, s),
    )


async def _require(db: AsyncSession, session_id: str) -> Session:
    s = await load_session(db, session_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Session not found")
    return s


async def _append_turns(db: AsyncSession, s: Session, turns: list[Turn]) -> list[TranscriptSegment]:
    if not turns:
        return []
    last_idx = await db.scalar(
        select(func.coalesce(func.max(TranscriptSegment.idx), -1)).where(TranscriptSegment.session_id == s.id)
    )
    added: list[TranscriptSegment] = []
    for offset, turn in enumerate(turns, start=1):
        seg = TranscriptSegment(
            session_id=s.id,
            idx=last_idx + offset,
            speaker_label=turn.speaker_label,
            start_sec=turn.start_sec,
            end_sec=turn.end_sec,
            text=turn.text,
        )
        db.add(seg)
        added.append(seg)
    s.duration_seconds = max(s.duration_seconds or 0.0, max(t.end_sec for t in turns))
    await db.flush()
    return added


@router.get("", response_model=list[SessionSummary])
async def list_sessions(
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
):
    rows = (
        await db.scalars(
            select(Session)
            .options(defer(Session.embedding), defer(Session.embedding_blob))
            .order_by(Session.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
    ).all()
    if not rows:
        return []
    ids = [r.id for r in rows]

    async def counts(model, *conditions) -> dict[str, int]:
        result = await db.execute(
            select(model.session_id, func.count()).where(model.session_id.in_(ids), *conditions).group_by(model.session_id)
        )
        return dict(result.all())

    segments = await counts(TranscriptSegment)
    actions = await counts(ActionItem, ActionItem.status == "suggested")
    events = await counts(CalendarEvent, CalendarEvent.status == "suggested")
    return [
        to_summary(r, segments.get(r.id, 0), actions.get(r.id, 0), events.get(r.id, 0))
        for r in rows
    ]


@router.patch("/{session_id}", response_model=SessionDetail)
async def update_session(session_id: str, payload: SessionUpdate, db: AsyncSession = Depends(get_db)):
    """Rename a session or change its participants (used by the inline title editor)."""
    s = await _require(db, session_id)
    if payload.title is not None:
        s.title = payload.title.strip()
    if payload.participants is not None:
        s.participants = [p.strip() for p in payload.participants if p.strip()]
    await db.commit()
    return await to_detail(db, await _require(db, session_id))


@router.post("", response_model=SessionDetail, status_code=status.HTTP_201_CREATED)
async def create_session(payload: SessionCreate, db: AsyncSession = Depends(get_db)):
    s = Session(
        title=payload.title,
        source=payload.source,
        participants=list(payload.participants),
        status="recording",
    )
    db.add(s)
    await db.commit()
    return await to_detail(db, await _require(db, s.id))


@router.get("/{session_id}", response_model=SessionDetail)
async def get_session(session_id: str, db: AsyncSession = Depends(get_db)):
    return await to_detail(db, await _require(db, session_id))


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_session(session_id: str, db: AsyncSession = Depends(get_db)):
    s = await _require(db, session_id)
    await db.delete(s)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{session_id}/upload", response_model=SessionDetail)
async def upload_audio(session_id: str, file: UploadFile = File(...), db: AsyncSession = Depends(get_db)):
    """Attach a recorded call/meeting file (.wav, .mp3, .m4a, .webm) and transcribe it."""
    s = await _require(db, session_id)
    filename = Path(file.filename or "audio.wav").name
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"Unsupported file type: {ext or 'none'}")
    content = await file.read()
    if not content:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Empty file")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "File exceeds 200 MB")

    settings = get_settings()
    (settings.upload_dir / f"{s.id}{ext}").write_bytes(content)

    turns = await transcribe_file(content, filename)
    await _append_turns(db, s, turns)
    s.audio_filename = filename
    s.status = "transcribed"
    if s.title in ("", "새 세션"):
        s.title = Path(filename).stem[:200]
    await db.commit()
    return await to_detail(db, await _require(db, session_id))


@router.post("/{session_id}/segments", response_model=SessionDetail)
async def add_segments(session_id: str, payload: list[SegmentIn], db: AsyncSession = Depends(get_db)):
    """Paste or import a transcript directly (no audio)."""
    s = await _require(db, session_id)
    turns = [
        Turn(p.speaker_label, p.start_sec, p.end_sec or p.start_sec, p.text) for p in payload
    ]
    last_idx = await db.scalar(
        select(func.coalesce(func.max(TranscriptSegment.idx), -1)).where(TranscriptSegment.session_id == s.id)
    )
    for offset, (p, t) in enumerate(zip(payload, turns), start=1):
        db.add(
            TranscriptSegment(
                session_id=s.id,
                idx=last_idx + offset,
                speaker_label=t.speaker_label,
                speaker_name=p.speaker_name,
                start_sec=t.start_sec,
                end_sec=t.end_sec,
                text=t.text,
            )
        )
    if payload:
        s.duration_seconds = max(s.duration_seconds or 0.0, max(t.end_sec for t in turns))
        s.status = "transcribed"
    await db.commit()
    return await to_detail(db, await _require(db, session_id))


@router.patch("/{session_id}/speakers", response_model=SessionDetail)
async def map_speakers(session_id: str, payload: SpeakerMap, db: AsyncSession = Depends(get_db)):
    """Map diarized labels ("Speaker A") to contact names ("김민수")."""
    s = await _require(db, session_id)
    for seg in s.segments:
        if seg.speaker_label in payload.mapping:
            seg.speaker_name = payload.mapping[seg.speaker_label].strip() or None
    await db.commit()
    return await to_detail(db, await _require(db, session_id))


@router.post("/{session_id}/analyze", response_model=SessionDetail)
async def analyze(session_id: str, db: AsyncSession = Depends(get_db)):
    """Run the agent: title, 3-line summary, decisions, action items, calendar events, tags."""
    s = await _require(db, session_id)
    if not s.segments:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "녹취 내용이 없습니다. 녹음하거나, 파일을 업로드하거나, 녹취문을 붙여넣은 뒤 분석하세요."
        )
    await run_analysis(db, session_id)
    return await to_detail(db, await _require(db, session_id))
