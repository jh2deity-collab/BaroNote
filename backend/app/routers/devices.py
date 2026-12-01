"""Phone pairing and recording upload.

Desktop:  POST /api/devices/pairing-codes   -> a 6-digit code (valid 10 minutes)
          GET  /api/devices                  -> paired phones
          DELETE /api/devices/{id}           -> unpair a phone
          GET  /api/network                  -> LAN addresses for the pairing QR code
Phone:    POST /api/devices/claim            -> exchange the code for a device token (once)
          GET  /api/devices/me               -> check the token
          POST /api/devices/recordings       -> upload a recording (+ the transcript the phone already has)
"""

from __future__ import annotations

from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, Response, UploadFile, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.db import get_db
from app.models import Device, Session, TranscriptSegment, utcnow
from app.services.mobile_ingest import (
    claim_device,
    create_pairing_code,
    current_device,
    lan_addresses,
    parse_phone_transcript,
    process_recording,
)
from app.services.stt_service import ALLOWED_EXTENSIONS

router = APIRouter(prefix="/api", tags=["devices"])
MAX_UPLOAD_BYTES = 200 * 1024 * 1024


class ClaimIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(pattern=r"^\d{6}$")
    name: str = Field(default="모바일", max_length=100)


class DeviceOut(BaseModel):
    id: str
    name: str
    created_at: datetime
    last_seen_at: datetime | None


def _device_out(d: Device) -> DeviceOut:
    return DeviceOut(id=d.id, name=d.name, created_at=d.created_at, last_seen_at=d.last_seen_at)


@router.post("/devices/pairing-codes", status_code=status.HTTP_201_CREATED)
async def new_pairing_code(db: AsyncSession = Depends(get_db)):
    row = await create_pairing_code(db)
    return {
        "code": row.code,
        "expires_at": row.expires_at,
        "ttl_seconds": int((row.expires_at - utcnow()).total_seconds()),
        "addresses": lan_addresses(),
    }


@router.post("/devices/claim", response_model=dict)
async def claim(payload: ClaimIn, db: AsyncSession = Depends(get_db)):
    device, token = await claim_device(db, payload.code, payload.name)
    return {"device": _device_out(device).model_dump(mode="json"), "token": token}


@router.get("/devices/me", response_model=DeviceOut)
async def whoami(device: Device = Depends(current_device)):
    return _device_out(device)


@router.get("/devices", response_model=list[DeviceOut])
async def list_devices(db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(Device).order_by(Device.created_at.desc()))).all()
    return [_device_out(r) for r in rows]


@router.delete("/devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unpair(device_id: str, db: AsyncSession = Depends(get_db)):
    device = await db.get(Device, device_id)
    if device is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "기기를 찾을 수 없습니다.")
    await db.delete(device)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/network")
async def network():
    return {"addresses": lan_addresses(), "api_port": 8000}


def _parse_recorded_at(raw: str | None) -> datetime:
    if not raw:
        return utcnow()
    try:
        dt = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "녹음 시각 형식이 올바르지 않습니다.") from exc
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


@router.post("/devices/recordings", status_code=status.HTTP_202_ACCEPTED)
async def upload_recording(
    background: BackgroundTasks,
    device: Device = Depends(current_device),
    file: UploadFile = File(...),
    client_ref: str = Form(..., min_length=8, max_length=64),
    title: str = Form(default="모바일 녹음", max_length=200),
    duration_sec: float = Form(default=0.0, ge=0, le=60 * 60 * 12),
    recorded_at: str | None = Form(default=None),
    transcript: str | None = Form(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Idempotent: uploading the same client_ref again returns the existing session."""
    existing = await db.scalar(select(Session).where(Session.client_ref == client_ref))
    if existing is not None:
        return {"id": existing.id, "status": existing.status, "duplicate": True}

    filename = Path(file.filename or "recording.webm").name
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, f"지원하지 않는 형식입니다: {ext or 'none'}")
    content = await file.read()
    if not content:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "빈 파일입니다.")
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "파일이 200 MB를 넘습니다.")
    phone_turns = parse_phone_transcript(transcript)

    session = Session(
        title=(title.strip() or "모바일 녹음")[:200],
        source="mobile",
        status="processing",
        created_at=_parse_recorded_at(recorded_at),
        duration_seconds=duration_sec,
        participants=[],
        audio_filename=filename,
        client_ref=client_ref,
    )
    db.add(session)
    await db.flush()
    for idx, turn in enumerate(phone_turns):
        db.add(
            TranscriptSegment(
                session_id=session.id,
                idx=idx,
                speaker_label="Speaker A",
                speaker_name=turn["speaker_name"],
                start_sec=turn["start_sec"],
                end_sec=turn["end_sec"],
                text=turn["text"],
            )
        )
    await db.commit()

    path = get_settings().upload_dir / f"{session.id}{ext}"
    path.write_bytes(content)
    background.add_task(process_recording, session.id, path)
    return {"id": session.id, "status": "processing", "device": device.name, "duplicate": False}


@router.post("/sessions/{session_id}/transcribe", status_code=status.HTTP_202_ACCEPTED)
async def transcribe_later(session_id: str, background: BackgroundTasks, db: AsyncSession = Depends(get_db)):
    """Transcribe and analyse a recording that was waiting for a speech key (e.g. uploaded before the key was added)."""
    s = await db.get(Session, session_id)
    if s is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "세션을 찾을 수 없습니다.")
    if s.status not in ("awaiting_transcription", "error"):
        raise HTTPException(status.HTTP_409_CONFLICT, "이 세션은 녹취 대기 상태가 아닙니다.")
    if not get_settings().deepgram_ready:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "DEEPGRAM_API_KEY가 설정되지 않았습니다.")
    audio = next(get_settings().upload_dir.glob(f"{session_id}.*"), None)
    if audio is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "원본 녹음 파일이 없습니다.")
    s.status = "processing"
    await db.commit()
    background.add_task(process_recording, session_id, audio)
    return {"id": session_id, "status": "processing"}

