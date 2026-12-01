"""Loads sessions and persists agent analysis results."""

from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import defer, selectinload

from app.models import ActionItem, CalendarEvent, Session
from app.services.agent_engine import Utterance, analyze_transcript, engine_name
from app.services.search_service import embed, pack_embedding, session_document


async def load_session(db: AsyncSession, session_id: str) -> Session | None:
    return await db.scalar(
        select(Session)
        .where(Session.id == session_id)
        .options(
            selectinload(Session.segments),
            selectinload(Session.action_items),
            selectinload(Session.calendar_events),
            defer(Session.embedding),
            defer(Session.embedding_blob),
        )
        .execution_options(populate_existing=True)
    )


async def run_analysis(db: AsyncSession, session_id: str) -> None:
    """Run the agent over the transcript and store title, summary, tags, suggestions and embedding.

    Previously suggested (unapproved) items are replaced; approved items are kept.
    """
    s = await load_session(db, session_id)
    if s is None:
        raise LookupError(session_id)

    utterances = [Utterance(speaker=seg.speaker_name or seg.speaker_label, text=seg.text) for seg in s.segments]
    analysis = await analyze_transcript(utterances, s.created_at, list(s.participants or []))

    for item in list(s.action_items):
        if item.status == "suggested":
            await db.delete(item)
    for event in list(s.calendar_events):
        if event.status == "suggested":
            await db.delete(event)

    s.title = analysis.title[:200]
    s.tags = list(analysis.tags)
    s.summary = {
        "three_line_summary": list(analysis.three_line_summary),
        "decisions": list(analysis.decisions),
        "engine": engine_name(),
        "analyzed_at": datetime.now(timezone.utc).replace(tzinfo=None).isoformat(timespec="seconds"),
    }
    s.embedding_blob = pack_embedding(embed(session_document(s.title, analysis.three_line_summary, [seg.text for seg in s.segments])))
    s.embedding = None
    s.status = "ready"

    for ai in analysis.action_items:
        db.add(
            ActionItem(
                session_id=s.id,
                title=ai.title[:300],
                kind=ai.kind,
                assignee=ai.assignee,
                due_date=ai.due_date,
                priority=ai.priority,
                status="suggested",
            )
        )
    for ev in analysis.calendar_events:
        db.add(
            CalendarEvent(
                session_id=s.id,
                title=ev.title[:200],
                start_iso=ev.start_iso,
                end_iso=ev.end_iso,
                location=ev.location,
                status="suggested",
            )
        )
    await db.commit()
