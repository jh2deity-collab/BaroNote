"""Real-time transcription over WebSocket.

Protocol (browser <-> BaroNote):
  client -> {"type": "start", "sample_rate": 48000}      first message, announces PCM format
  server -> {"type": "ready"}                             Deepgram connection is open, start sending audio
  client -> <binary frames of 16-bit little-endian PCM>   mono audio
  server -> {"type": "interim"|"final", "speaker", "start_sec", "end_sec", "text"}
  client -> {"type": "stop"}                              finish: Deepgram flushes remaining speech
  server -> {"type": "closed", "segments": N}             all final segments are persisted
  server -> {"type": "error", "message": "..."}           on any failure (connection then closes)

Final results are written to the database as they arrive, so a dropped connection keeps what was said.
"""

from __future__ import annotations

import asyncio
import json
import logging
from contextlib import suppress
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import func, select

from app.db import SessionLocal
from app.errors import NotConfigured, ProviderError
from app.models import Session, TranscriptSegment
from app.services.stt_service import open_live_stream, parse_live_result

router = APIRouter(tags=["live"])
log = logging.getLogger("baronote.live")

START_TIMEOUT_SEC = 10
DRAIN_TIMEOUT_SEC = 15
SAMPLE_RATE_RANGE = (8000, 48000)


async def _next_index(session_id: str) -> int:
    async with SessionLocal() as db:
        top = await db.scalar(
            select(func.coalesce(func.max(TranscriptSegment.idx), -1)).where(TranscriptSegment.session_id == session_id)
        )
    return int(top) + 1


async def _save_final(session_id: str, idx: int, evt: dict[str, Any]) -> None:
    async with SessionLocal() as db:
        db.add(
            TranscriptSegment(
                session_id=session_id,
                idx=idx,
                speaker_label=evt["speaker"],
                start_sec=evt["start_sec"],
                end_sec=evt["end_sec"],
                text=evt["text"],
            )
        )
        s = await db.get(Session, session_id)
        if s is not None:
            s.duration_seconds = max(s.duration_seconds or 0.0, evt["end_sec"])
            s.status = "transcribed"
        await db.commit()


async def _set_status(session_id: str, status: str) -> None:
    async with SessionLocal() as db:
        s = await db.get(Session, session_id)
        if s is not None:
            s.status = status
            await db.commit()


async def _send(websocket: WebSocket, payload: dict[str, Any]) -> None:
    with suppress(Exception):  # the client may already be gone
        await websocket.send_json(payload)


@router.websocket("/ws/live/{session_id}")
async def live_session(websocket: WebSocket, session_id: str) -> None:
    await websocket.accept()

    async with SessionLocal() as db:
        exists = await db.get(Session, session_id)
    if exists is None:
        await _send(websocket, {"type": "error", "message": "세션을 찾을 수 없습니다."})
        await websocket.close(code=1008)
        return

    try:
        first = await asyncio.wait_for(websocket.receive_json(), START_TIMEOUT_SEC)
    except Exception:  # noqa: BLE001 - timeout, bad JSON or disconnect before start
        await _send(websocket, {"type": "error", "message": "녹음 시작 신호를 받지 못했습니다."})
        await websocket.close(code=1002)
        return
    if first.get("type") != "start":
        await _send(websocket, {"type": "error", "message": "첫 메시지는 start 여야 합니다."})
        await websocket.close(code=1002)
        return

    sample_rate = min(max(int(first.get("sample_rate", 16000)), SAMPLE_RATE_RANGE[0]), SAMPLE_RATE_RANGE[1])
    counter = {"idx": await _next_index(session_id), "final": 0}

    try:
        async with open_live_stream(sample_rate) as dg:
            await _set_status(session_id, "recording")
            await _send(websocket, {"type": "ready"})

            async def read_results() -> None:
                async for raw in dg:
                    if isinstance(raw, bytes):
                        continue
                    try:
                        evt = parse_live_result(json.loads(raw))
                    except (json.JSONDecodeError, KeyError, ValueError, TypeError):
                        log.warning("unparseable Deepgram message for session %s", session_id)
                        continue
                    if evt is None:
                        continue
                    if evt["type"] == "final":
                        await _save_final(session_id, counter["idx"], evt)
                        counter["idx"] += 1
                        counter["final"] += 1
                    await _send(websocket, evt)

            reader = asyncio.create_task(read_results())
            try:
                while True:
                    message = await websocket.receive()
                    if message["type"] == "websocket.disconnect":
                        break
                    if message.get("bytes"):
                        await dg.send(message["bytes"])
                    elif message.get("text"):
                        if json.loads(message["text"]).get("type") == "stop":
                            break
            finally:
                with suppress(Exception):
                    await dg.send(json.dumps({"type": "CloseStream"}))

            with suppress(asyncio.TimeoutError, Exception):
                await asyncio.wait_for(reader, DRAIN_TIMEOUT_SEC)
            reader.cancel()
            await _send(websocket, {"type": "closed", "segments": counter["final"]})

    except NotConfigured as exc:
        await _send(websocket, {"type": "error", "message": str(exc)})
    except ProviderError as exc:
        log.error("live provider error for session %s: %s", session_id, exc)
        await _send(websocket, {"type": "error", "message": str(exc)})
    except WebSocketDisconnect:
        log.info("browser disconnected from live session %s", session_id)
    finally:
        with suppress(Exception):
            await websocket.close()
