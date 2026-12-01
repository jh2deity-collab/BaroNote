"""Summaries, decisions, action items, calendar events and tags.

With OPENAI_API_KEY: OpenAI Structured Outputs. The response must match AgentAnalysis exactly
(strict JSON Schema + Pydantic validation); provider failures surface as ProviderError.
Without a key: the offline rule engine in local_analyzer.py, so the app works with no accounts.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Any

import httpx
from pydantic import ValidationError

from app.config import get_settings
from app.errors import ProviderError
from app.schemas import AgentAnalysis
from app.services.local_analyzer import analyze_local

OPENAI_URL = "https://api.openai.com/v1/chat/completions"

SYSTEM_PROMPT = """You are BaroNote, a personal and workplace call-intelligence agent.
Read the diarized transcript and extract only what was explicitly said. Never invent names, dates or commitments.
- Write title, summary, decisions and action items in the transcript's language (Korean stays Korean).
- three_line_summary: exactly 3 crisp lines. Line 1 is the core conclusion.
- decisions: only agreements or facts the participants confirmed.
- action_items: concrete follow-ups. assignee is the speaker who committed, or a named person, otherwise null.
  kind is one of task, email, call, meeting, quotation.
- calendar_events: only meetings with a date and time. Resolve relative expressions ("다음 주 화요일", "내일")
  against the reference datetime supplied by the user. Use ISO 8601 with +09:00. Default meeting length is 1 hour.
- tags: 1-5 short topic tags.
If something is absent, return an empty list or null."""


@dataclass(frozen=True)
class Utterance:
    speaker: str  # display name (contact name or "나")
    text: str


def _strict_schema(node: Any) -> Any:
    """OpenAI strict mode: every object needs additionalProperties=false and all keys required."""
    if isinstance(node, dict):
        if node.get("type") == "object" or "properties" in node:
            node["additionalProperties"] = False
            node["required"] = list(node.get("properties", {}).keys())
        for value in node.values():
            _strict_schema(value)
    elif isinstance(node, list):
        for value in node:
            _strict_schema(value)
    return node


def engine_name() -> str:
    """Which engine analyze_transcript() uses right now (stored with each analysis)."""
    settings = get_settings()
    return f"openai:{settings.openai_model}" if settings.openai_api_key else "local-rules"


async def analyze_transcript(
    utterances: list[Utterance],
    reference: datetime,
    participants: list[str],
) -> AgentAnalysis:
    settings = get_settings()
    if not settings.openai_api_key:
        return analyze_local(utterances, reference, participants)

    transcript = "\n".join(f"[{u.speaker}] {u.text}" for u in utterances)
    user_msg = (
        f"Reference datetime (KST): {reference:%Y-%m-%d %H:%M}\n"
        f"Known participants: {', '.join(participants) or 'unknown'}\n\n"
        f"TRANSCRIPT:\n{transcript}"
    )
    body = {
        "model": settings.openai_model,
        "temperature": 0.2,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {"role": "user", "content": user_msg},
        ],
        "response_format": {
            "type": "json_schema",
            "json_schema": {
                "name": "baronote_session_analysis",
                "strict": True,
                "schema": _strict_schema(AgentAnalysis.model_json_schema()),
            },
        },
    }
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            resp = await client.post(
                OPENAI_URL,
                headers={"Authorization": f"Bearer {settings.openai_api_key}"},
                json=body,
            )
            resp.raise_for_status()
        content = resp.json()["choices"][0]["message"]["content"]
        analysis = AgentAnalysis.model_validate_json(content)
    except httpx.HTTPError as exc:
        raise ProviderError(f"OpenAI 요청이 실패했습니다: {exc}") from exc
    except (KeyError, IndexError, ValidationError) as exc:
        raise ProviderError(f"OpenAI 응답을 해석하지 못했습니다: {exc}") from exc
    return normalize(analysis)


def normalize(analysis: AgentAnalysis) -> AgentAnalysis:
    lines = [line.strip() for line in analysis.three_line_summary if line.strip()][:3]
    while len(lines) < 3:
        lines.append("—")
    return analysis.model_copy(update={"three_line_summary": lines, "tags": analysis.tags[:5]})
