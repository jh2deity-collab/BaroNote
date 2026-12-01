"""Speech-to-text with speaker diarization via Deepgram (Nova-3).

Two paths:
  * transcribe_file()  - pre-recorded audio upload (REST).
  * open_live_stream() - real-time streaming over WebSocket. The router pumps browser PCM into it
                         and reads interim/final results back.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx
import websockets

from app.config import get_settings
from app.errors import NotConfigured, ProviderError

DEEPGRAM_REST = "https://api.deepgram.com/v1/listen"
DEEPGRAM_WS = "wss://api.deepgram.com/v1/listen"
MIME = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
}
ALLOWED_EXTENSIONS = set(MIME)


@dataclass(frozen=True)
class Turn:
    speaker_label: str
    start_sec: float
    end_sec: float
    text: str


def mime_for(filename: str) -> str:
    return MIME.get(Path(filename).suffix.lower(), "application/octet-stream")


def _api_key() -> str:
    key = get_settings().deepgram_api_key
    if not key:
        raise NotConfigured("DEEPGRAM_API_KEY가 설정되지 않았습니다. backend/.env에 키를 추가하세요.")
    return key


def speaker_label(index: int) -> str:
    return f"Speaker {chr(ord('A') + int(index))}"


async def transcribe_file(content: bytes, filename: str) -> list[Turn]:
    """Transcribe a complete recording with diarization."""
    params = {
        "model": get_settings().deepgram_model,
        "language": get_settings().stt_language,
        "diarize": "true",
        "utterances": "true",
        "smart_format": "true",
        "punctuate": "true",
    }
    headers = {"Authorization": f"Token {_api_key()}", "Content-Type": mime_for(filename)}
    try:
        async with httpx.AsyncClient(timeout=600) as client:
            resp = await client.post(DEEPGRAM_REST, params=params, headers=headers, content=content)
            resp.raise_for_status()
    except httpx.HTTPError as exc:
        raise ProviderError(f"Deepgram 파일 녹취에 실패했습니다: {exc}") from exc

    turns: list[Turn] = []
    for utt in resp.json().get("results", {}).get("utterances", []) or []:
        text = (utt.get("transcript") or "").strip()
        if text:
            turns.append(
                Turn(
                    speaker_label=speaker_label(utt.get("speaker", 0)),
                    start_sec=float(utt["start"]),
                    end_sec=float(utt["end"]),
                    text=text,
                )
            )
    return turns


def live_url(sample_rate: int) -> str:
    params = {
        "model": get_settings().deepgram_model,
        "language": get_settings().stt_language,
        "encoding": "linear16",
        "sample_rate": str(sample_rate),
        "channels": "1",
        "diarize": "true",
        "interim_results": "true",
        "smart_format": "true",
        "punctuate": "true",
        "endpointing": "300",
        "utterance_end_ms": "1000",
        "vad_events": "true",
    }
    return f"{DEEPGRAM_WS}?{urlencode(params)}"


@asynccontextmanager
async def open_live_stream(sample_rate: int) -> AsyncIterator[Any]:
    """Open a Deepgram live connection. Yields a websocket: send() audio bytes, iterate for JSON results."""
    key = _api_key()
    try:
        async with websockets.connect(
            live_url(sample_rate),
            additional_headers={"Authorization": f"Token {key}"},
            max_size=None,
        ) as ws:
            yield ws
    except (OSError, websockets.WebSocketException) as exc:
        raise ProviderError(f"Deepgram 실시간 연결에 실패했습니다: {exc}") from exc


def parse_live_result(message: dict[str, Any]) -> dict[str, Any] | None:
    """Turn a Deepgram 'Results' message into {type, speaker, start_sec, end_sec, text}.

    Returns None for metadata, utterance-end and empty messages.
    """
    if message.get("type") != "Results":
        return None
    alternatives = (message.get("channel") or {}).get("alternatives") or []
    if not alternatives:
        return None
    best = alternatives[0]
    text = (best.get("transcript") or "").strip()
    if not text:
        return None
    words = best.get("words") or []
    speakers = [w.get("speaker") for w in words if w.get("speaker") is not None]
    speaker = max(set(speakers), key=speakers.count) if speakers else 0
    start = float(words[0]["start"]) if words else float(message.get("start", 0.0))
    end = float(words[-1]["end"]) if words else start + float(message.get("duration", 0.0))
    return {
        "type": "final" if message.get("is_final") else "interim",
        "speaker": speaker_label(speaker),
        "start_sec": start,
        "end_sec": end,
        "text": text,
    }
