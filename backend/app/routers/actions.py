"""Smart action approval, internal calendar / task agenda, and .ics export."""

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import ActionItem, CalendarEvent, Session
from app.schemas import ActionItemOut, AgendaEvent, AgendaTask, CalendarEventOut, StatusUpdate

router = APIRouter(prefix="/api", tags=["actions"])
KST = timezone(timedelta(hours=9))


async def _item(db: AsyncSession, item_id: str) -> ActionItem:
    item = await db.get(ActionItem, item_id)
    if item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Action item not found")
    return item


async def _event(db: AsyncSession, event_id: str) -> CalendarEvent:
    event = await db.get(CalendarEvent, event_id)
    if event is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Calendar event not found")
    return event


# --------------------------------------------------------------------------- #
# Smart Action Cards
# --------------------------------------------------------------------------- #
@router.patch("/actions/items/{item_id}", response_model=ActionItemOut)
async def set_item_status(item_id: str, payload: StatusUpdate, db: AsyncSession = Depends(get_db)):
    item = await _item(db, item_id)
    item.status = payload.status
    await db.commit()
    return ActionItemOut.model_validate(item)


@router.post("/actions/items/{item_id}/approve", response_model=ActionItemOut)
async def approve_item(item_id: str, db: AsyncSession = Depends(get_db)):
    """Approve & Sync: the task appears in the agenda and in the .ics feed."""
    item = await _item(db, item_id)
    item.status = "approved"
    await db.commit()
    return ActionItemOut.model_validate(item)


@router.patch("/actions/events/{event_id}", response_model=CalendarEventOut)
async def set_event_status(event_id: str, payload: StatusUpdate, db: AsyncSession = Depends(get_db)):
    event = await _event(db, event_id)
    event.status = payload.status
    await db.commit()
    return CalendarEventOut.model_validate(event)


@router.post("/actions/events/{event_id}/approve", response_model=CalendarEventOut)
async def approve_event(event_id: str, db: AsyncSession = Depends(get_db)):
    event = await _event(db, event_id)
    event.status = "approved"
    await db.commit()
    return CalendarEventOut.model_validate(event)


# --------------------------------------------------------------------------- #
# Agenda
# --------------------------------------------------------------------------- #
@router.get("/calendar/events", response_model=list[AgendaEvent])
async def agenda_events(db: AsyncSession = Depends(get_db)):
    rows = await db.execute(
        select(CalendarEvent, Session.title)
        .join(Session, Session.id == CalendarEvent.session_id)
        .where(CalendarEvent.status == "approved")
        .order_by(CalendarEvent.start_iso)
    )
    return [
        AgendaEvent(
            id=ev.id,
            session_id=ev.session_id,
            session_title=title,
            title=ev.title,
            start_iso=ev.start_iso,
            end_iso=ev.end_iso,
            location=ev.location,
        )
        for ev, title in rows.all()
    ]


@router.get("/calendar/tasks", response_model=list[AgendaTask])
async def agenda_tasks(db: AsyncSession = Depends(get_db)):
    rows = await db.execute(
        select(ActionItem, Session.title)
        .join(Session, Session.id == ActionItem.session_id)
        .where(ActionItem.status.in_(["approved", "done"]))
        .order_by(ActionItem.due_date.is_(None), ActionItem.due_date, ActionItem.created_at)
    )
    return [
        AgendaTask(
            id=item.id,
            session_id=item.session_id,
            session_title=title,
            title=item.title,
            kind=item.kind,
            assignee=item.assignee,
            due_date=item.due_date,
            priority=item.priority,
            status=item.status,
        )
        for item, title in rows.all()
    ]


# --------------------------------------------------------------------------- #
# ICS export (RFC 5545)
# --------------------------------------------------------------------------- #
def _escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace(";", r"\;").replace(",", r"\,").replace("\n", r"\n")


def _utc_stamp(iso: str) -> str:
    dt = datetime.fromisoformat(iso)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=KST)
    return dt.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def build_ics(events: list[AgendaEvent], tasks: list[AgendaTask]) -> str:
    now = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//BaroNote//Agent//KO", "CALSCALE:GREGORIAN"]
    for ev in events:
        lines += [
            "BEGIN:VEVENT",
            f"UID:{ev.id}@baronote.local",
            f"DTSTAMP:{now}",
            f"DTSTART:{_utc_stamp(ev.start_iso)}",
            f"DTEND:{_utc_stamp(ev.end_iso)}",
            f"SUMMARY:{_escape(ev.title)}",
            f"DESCRIPTION:{_escape('BaroNote 세션: ' + ev.session_title)}",
        ]
        if ev.location:
            lines.append(f"LOCATION:{_escape(ev.location)}")
        lines.append("END:VEVENT")
    for task in tasks:
        lines += ["BEGIN:VTODO", f"UID:{task.id}@baronote.local", f"DTSTAMP:{now}", f"SUMMARY:{_escape(task.title)}"]
        if task.due_date:
            lines.append(f"DUE;VALUE=DATE:{task.due_date.replace('-', '')}")
        priority = {"high": 1, "medium": 5}.get(task.priority, 9)
        lines += [f"PRIORITY:{priority}", "END:VTODO"]
    lines.append("END:VCALENDAR")
    return "\r\n".join(lines) + "\r\n"


@router.get("/calendar/export.ics")
async def export_ics(db: AsyncSession = Depends(get_db)):
    events = await agenda_events(db)
    tasks = await agenda_tasks(db)
    return Response(
        content=build_ics(events, tasks),
        media_type="text/calendar; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="baronote-agenda.ics"'},
    )
