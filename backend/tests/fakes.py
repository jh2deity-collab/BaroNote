"""Fake provider clients used by the tests. They mimic the real response shapes."""

import asyncio
import json
from contextlib import asynccontextmanager

from app.schemas import AgentAnalysis, LLMActionItem, LLMCalendarEvent
from app.services.stt_service import Turn


class FakeLiveConnection:
    """Stands in for a Deepgram live websocket: send() records audio, iteration yields scripted results."""

    def __init__(self, results):
        self._results = results
        self.sent: list = []

    async def send(self, data):
        self.sent.append(data)

    def __aiter__(self):
        return self._iterate()

    async def _iterate(self):
        for result in self._results:
            yield json.dumps(result)
            await asyncio.sleep(0)


def fake_live_stream(results, captured: dict):
    @asynccontextmanager
    async def _open(sample_rate: int):
        captured["sample_rate"] = sample_rate
        conn = FakeLiveConnection(results)
        captured["conn"] = conn
        yield conn

    return _open


LIVE_RESULTS = [
    {
        "type": "Results",
        "is_final": False,
        "channel": {"alternatives": [{"transcript": "견적 단가", "words": [{"start": 0.0, "end": 0.4, "speaker": 0}]}]},
    },
    {
        "type": "Results",
        "is_final": True,
        "start": 0.0,
        "duration": 1.4,
        "channel": {
            "alternatives": [
                {
                    "transcript": "견적 단가를 조정할 수 있을까요?",
                    "words": [
                        {"word": "견적", "start": 0.0, "end": 0.4, "speaker": 0},
                        {"word": "조정", "start": 1.0, "end": 1.4, "speaker": 0},
                    ],
                }
            ]
        },
    },
    {"type": "Metadata", "request_id": "abc"},
    {
        "type": "Results",
        "is_final": True,
        "start": 3.0,
        "duration": 1.2,
        "channel": {
            "alternatives": [
                {
                    "transcript": "네, 5% 낮춰 드릴 수 있어요.",
                    "words": [
                        {"word": "네", "start": 3.0, "end": 3.2, "speaker": 1},
                        {"word": "낮춰", "start": 4.0, "end": 4.2, "speaker": 1},
                    ],
                }
            ]
        },
    },
]


FILE_TURNS = [
    Turn("Speaker A", 0.0, 3.0, "견적 단가 조정 가능할까요?"),
    Turn("Speaker B", 3.0, 6.0, "월 1,000건 이상이면 5% 낮춰 드릴 수 있어요."),
    Turn("Speaker A", 6.0, 9.0, "좋습니다. 견적서 수정본은 오늘 중으로 메일로 보내 드리겠습니다."),
]


def fake_analysis(title: str = "견적 단가 협상") -> AgentAnalysis:
    return AgentAnalysis(
        title=title,
        three_line_summary=[
            f"{title} — 단가 5% 조정 논의",
            "월 1,000건 이상 물량에 대해 5% 할인 확정",
            "견적서 수정본 메일 발송 예정",
        ],
        decisions=["월 1,000건 이상 물량에 5% 할인 적용"],
        action_items=[
            LLMActionItem(
                title="견적서 수정본 메일 발송",
                kind="email",
                assignee="나",
                due_date="2026-12-02",
                priority="high",
            )
        ],
        calendar_events=[
            LLMCalendarEvent(
                title="김민수 미팅",
                start_iso="2026-12-08T14:00:00+09:00",
                end_iso="2026-12-08T15:00:00+09:00",
                location="본사 회의실",
            )
        ],
        tags=["견적/가격"],
    )
