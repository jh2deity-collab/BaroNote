"""Phone recordings: pairing, authentication, storage and automatic background processing.

Flow for one uploaded recording:
  1. The route stores the audio and creates a session (status "processing") with an idempotency key.
  2. A background task transcribes it (Deepgram, when configured) or accepts the transcript the phone
     already produced, then runs the analysis engine. Status moves to "ready" (or "awaiting_transcription"
     when there is no audio transcription available yet, or "error").
The desktop inbox polls the session list, so the result appears without any manual step.
"""

from __future__ import annotations

import hashlib
import json
import logging
import secrets
import socket
from datetime import timedelta
from pathlib import Path

from fastapi import Depends, Header, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import SessionLocal, get_db
from app.errors import NotConfigured, ProviderError
from app.models import Device, PairingCode, Session, TranscriptSegment, utcnow
from app.services.analysis import run_analysis
from app.services.stt_service import transcribe_file

log = logging.getLogger("baronote.mobile")
PAIRING_TTL = timedelta(minutes=10)
MAX_WRONG_ATTEMPTS = 5


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


async def create_pairing_code(db: AsyncSession) -> PairingCode:
    now = utcnow()
    code = f"{secrets.randbelow(1_000_000):06d}"
    row = PairingCode(code=code, created_at=now, expires_at=now + PAIRING_TTL)
    db.add(row)
    await db.commit()
    return row


async def claim_device(db: AsyncSession, code: str, name: str) -> tuple[Device, str]:
    """Exchange a valid pairing code for a device token. Returns (device, plaintext token) once."""
    row = await db.scalar(
        select(PairingCode)
        .where(PairingCode.used.is_(False), PairingCode.expires_at > utcnow())
        .order_by(PairingCode.created_at.desc())
    )
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "연결 코드가 없거나 만료되었습니다. 데스크톱에서 새 코드를 만드세요.")
    if not secrets.compare_digest(row.code, code):
        row.attempts += 1
        if row.attempts >= MAX_WRONG_ATTEMPTS:
            row.used = True
        await db.commit()
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "연결 코드가 올바르지 않습니다.")

    row.used = True
    token = secrets.token_urlsafe(32)
    device = Device(name=name.strip() or "모바일", token_hash=_hash(token), last_seen_at=utcnow())
    db.add(device)
    await db.commit()
    return device, token


async def current_device(
    authorization: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> Device:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "기기 인증이 필요합니다.")
    device = await db.scalar(select(Device).where(Device.token_hash == _hash(authorization[7:].strip())))
    if device is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "등록되지 않은 기기입니다. 다시 연결하세요.")
    device.last_seen_at = utcnow()
    await db.commit()
    return device


def lan_addresses() -> list[str]:
    """IPv4 addresses a phone on the same network can reach this computer at.

    The address the OS uses for outbound traffic (the default route, usually the Wi-Fi/LAN adapter) comes first,
    so it is the one selected by default. Virtual adapters (Hyper-V, VPN, Docker) follow.
    """
    primary: str | None = None
    try:  # no packets are sent: connect() on a UDP socket only picks the outbound interface
        probe = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            probe.connect(("10.255.255.255", 1))
            primary = probe.getsockname()[0]
        finally:
            probe.close()
    except OSError:
        primary = None

    others: set[str] = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            others.add(info[4][0])
    except OSError:
        pass

    usable = lambda a: not a.startswith(("127.", "169.254.", "0."))  # noqa: E731
    ordered = [primary] if primary and usable(primary) else []
    ordered += sorted(a for a in others if usable(a) and a != primary)
    return list(dict.fromkeys(ordered))


async def _set_status(session_id: str, new_status: str, summary: dict | None = None) -> None:
    async with SessionLocal() as db:
        s = await db.get(Session, session_id)
        if s is None:
            return
        s.status = new_status
        if summary is not None:
            s.summary = summary
        await db.commit()


async def process_recording(session_id: str, audio_path: Path | None) -> None:
    """Background pipeline: transcribe if needed, then analyse. Errors are recorded on the session."""
    try:
        async with SessionLocal() as db:
            s = await db.get(Session, session_id)
            has_transcript = s is not None and s.status == "processing" and bool(await _segment_count(db, session_id))

        if not has_transcript:
            if audio_path is None or not get_settings().deepgram_ready:
                # No way to transcribe yet: keep the audio and let the user transcribe it later.
                await _set_status(session_id, "awaiting_transcription")
                return
            turns = await transcribe_file(audio_path.read_bytes(), audio_path.name)
            async with SessionLocal() as db:
                await _append_turns(db, session_id, turns)
            await _set_status(session_id, "transcribed")

        async with SessionLocal() as db:
            await run_analysis(db, session_id)
        log.info("mobile recording %s processed", session_id)
    except (NotConfigured, ProviderError) as exc:
        log.error("mobile recording %s failed: %s", session_id, exc)
        await _set_status(session_id, "error", {"error": str(exc)})
    except Exception:  # noqa: BLE001 - never leave a session stuck in "processing"
        log.exception("mobile recording %s crashed", session_id)
        await _set_status(session_id, "error", {"error": "처리 중 예상치 못한 오류가 발생했습니다."})


async def _segment_count(db: AsyncSession, session_id: str) -> int:
    return int(await db.scalar(select(func.count()).where(TranscriptSegment.session_id == session_id)) or 0)


async def _append_turns(db: AsyncSession, session_id: str, turns) -> None:
    top = await db.scalar(
        select(func.coalesce(func.max(TranscriptSegment.idx), -1)).where(TranscriptSegment.session_id == session_id)
    )
    s = await db.get(Session, session_id)
    for offset, turn in enumerate(turns, start=1):
        db.add(
            TranscriptSegment(
                session_id=session_id,
                idx=int(top) + offset,
                speaker_label=turn.speaker_label,
                start_sec=turn.start_sec,
                end_sec=turn.end_sec,
                text=turn.text,
            )
        )
    if s is not None and turns:
        s.duration_seconds = max(s.duration_seconds or 0.0, max(t.end_sec for t in turns))
    await db.commit()


def parse_phone_transcript(raw: str | None) -> list[dict]:
    """The phone sends the speech it already recognised as a JSON list; reject anything malformed."""
    if not raw:
        return []
    try:
        items = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "녹취 데이터 형식이 올바르지 않습니다.") from exc
    if not isinstance(items, list):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "녹취 데이터는 목록이어야 합니다.")
    clean = []
    for item in items[:2000]:
        text = str(item.get("text", "")).strip()[:4000]
        if text:
            clean.append(
                {
                    "speaker_name": str(item.get("speaker_name", "나"))[:100] or "나",
                    "start_sec": max(0.0, float(item.get("start_sec", 0.0))),
                    "end_sec": max(0.0, float(item.get("end_sec", 0.0))),
                    "text": text,
                }
            )
    return clean

