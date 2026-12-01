"""Offline analysis engine: finds decisions, action items, meeting times and topics with local rules.

It needs no API key and no network. It is used whenever OPENAI_API_KEY is not configured, so the whole
workflow (record or paste -> summary -> approve -> calendar) works on a laptop with no accounts.

Rules are deliberately conservative: they only report what a sentence literally says (a stated weekday
and hour, a confirmation phrase, an explicit commitment). Anything ambiguous is left out, so the user is
never shown an invented meeting or task. OpenAI analysis, when configured, is more thorough.
"""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta

from app.schemas import AgentAnalysis, LLMActionItem, LLMCalendarEvent

WEEKDAYS = {"월": 0, "화": 1, "수": 2, "목": 3, "금": 4, "토": 5, "일": 6}
DATE_RE = re.compile(r"(다음\s*주|이번\s*주)?\s*(월|화|수|목|금|토|일)요일\s*(오전|오후)?\s*(\d{1,2})시")
DUE_RE = re.compile(r"(오늘|내일|모레|(?:다음\s*주|이번\s*주)?\s*(?:월|화|수|목|금|토|일)요일)\s*(?:까지|중)")
SENT_RE = re.compile(r"(?<=[.?!])\s+")

TAG_RULES: dict[str, tuple[str, ...]] = {
    "견적/가격": ("견적", "가격", "단가", "할인"),
    "계약": ("계약", "서명", "날인"),
    "일정": ("일정", "미팅", "회의", "방문", "면접"),
    "납기": ("납기", "배송", "출고"),
    "채용": ("채용", "면접", "지원자", "이력서"),
    "디자인": ("디자인", "시안", "대비", "레이아웃"),
    "예산": ("예산", "비용"),
}
DECISION_MARKERS = ("하기로", "확정", "결정", "로 진행", "진행하죠", "승인", "등록하겠습니다")
ACTION_MARKERS = (
    "보내 드", "보내겠", "메일로 보내", "전달", "공유", "준비", "확인하시죠",
    "드릴게요", "드리겠습니다", "부탁", "정리", "작성",
)
URGENT_MARKERS = ("오늘", "급", "긴급", "바로")
LOCATIONS = ("Google Meet", "Zoom", "줌", "화상", "온라인", "본사 회의실", "회의실", "사무실", "본사")
EVENT_WORDS = ("미팅", "회의", "면접", "통화")


def _next_weekday(ref: date, weekday: int, next_week: bool, allow_today: bool) -> date:
    if next_week:
        monday_next = ref - timedelta(days=ref.weekday()) + timedelta(days=7)
        return monday_next + timedelta(days=weekday)
    delta = (weekday - ref.weekday()) % 7
    if delta == 0 and not allow_today:
        delta = 7
    return ref + timedelta(days=delta)


def _due_date(sentence: str, reference: datetime) -> str | None:
    match = DUE_RE.search(sentence)
    if not match:
        return None
    word = match.group(1)
    today = reference.date()
    if word.startswith("오늘"):
        target = today
    elif word.startswith("내일"):
        target = today + timedelta(days=1)
    elif word.startswith("모레"):
        target = today + timedelta(days=2)
    else:
        weekday = next(WEEKDAYS[c] for c in word if c in WEEKDAYS)
        target = _next_weekday(today, weekday, next_week="다음" in word, allow_today=True)
    return target.isoformat()


def _event_from(match: re.Match[str], sentence: str, reference: datetime, participants: list[str]) -> LLMCalendarEvent:
    prefix, weekday_name, ampm, hour = match.group(1), match.group(2), match.group(3), int(match.group(4))
    if ampm == "오후" and hour < 12:
        hour += 12
    elif ampm == "오전" and hour == 12:
        hour = 0
    elif ampm is None and 1 <= hour <= 7:  # a bare "2시" in a business call means 14:00
        hour += 12
    day = _next_weekday(reference.date(), WEEKDAYS[weekday_name], next_week=bool(prefix and "다음" in prefix), allow_today=False)
    start = datetime(day.year, day.month, day.day, hour % 24, 0)
    end = start + timedelta(hours=1)
    location = next((loc for loc in LOCATIONS if loc in sentence), None)
    # Strip place names first: "회의실" (meeting room) must not be read as the event type "회의".
    wording = sentence
    for place in LOCATIONS:
        wording = wording.replace(place, " ")
    kind_word = next((w for w in EVENT_WORDS if w in wording), "미팅")
    who = f"{participants[0]} " if participants else ""
    return LLMCalendarEvent(
        title=f"{who}{kind_word}",
        start_iso=f"{start:%Y-%m-%dT%H:%M}:00+09:00",
        end_iso=f"{end:%Y-%m-%dT%H:%M}:00+09:00",
        location=location,
    )


def analyze_local(utterances, reference: datetime, participants: list[str]) -> AgentAnalysis:
    """`utterances` is a list of objects with .speaker and .text (see agent_engine.Utterance)."""
    full_text = " ".join(u.text for u in utterances)
    sentences = [(u.speaker, part.strip()) for u in utterances for part in SENT_RE.split(u.text) if part.strip()]

    # Most-mentioned topics first, so the title reflects what the call was actually about.
    scored = [(sum(full_text.count(k) for k in keywords), tag) for tag, keywords in TAG_RULES.items()]
    tags = [tag for count, tag in sorted(scored, key=lambda item: -item[0]) if count > 0][:5] or ["일반 논의"]

    decisions: list[str] = []
    for _, sentence in sentences:
        if any(m in sentence for m in DECISION_MARKERS) and sentence not in decisions:
            decisions.append(sentence)
    decisions = decisions[:5]

    events: list[LLMCalendarEvent] = []
    actions: dict[str, LLMActionItem] = {}
    for speaker, sentence in sentences:
        date_match = DATE_RE.search(sentence)
        # "월요일 오전 10시 전에 정리해서" is a deadline, not a meeting.
        if date_match and "전에" not in sentence[date_match.end() : date_match.end() + 6]:
            event = _event_from(date_match, sentence, reference, participants)
            # The same slot is often mentioned twice; merge so the richer sentence (location) wins.
            existing = next((e for e in events if e.start_iso == event.start_iso), None)
            if existing is None:
                events.append(event)
            elif existing.location is None and event.location is not None:
                events[events.index(existing)] = event
        if any(k in sentence for k in ACTION_MARKERS) and sentence[:120] not in actions:
            kind = "email" if ("메일" in sentence or "이메일" in sentence) else "quotation" if "견적" in sentence else "task"
            actions[sentence[:120]] = LLMActionItem(
                title=sentence[:120],
                kind=kind,
                assignee=speaker,
                due_date=_due_date(sentence, reference),
                priority="high" if any(k in sentence for k in URGENT_MARKERS) else "medium",
            )

    speakers = list(dict.fromkeys(u.speaker for u in utterances))
    title = f"{participants[0]} · {tags[0]}" if participants else f"{tags[0]} 논의"
    first_action = next(iter(actions.values())).title if actions else "후속 액션 없음"
    summary = [
        f"{tags[0]} 관련 논의 — 발화 {len(utterances)}건, 참여: {', '.join(speakers)}",
        decisions[0] if decisions else "확정된 결정 없음 — 후속 논의 필요",
        first_action,
    ]
    return AgentAnalysis(
        title=title[:80],
        three_line_summary=[line[:160] for line in summary],
        decisions=decisions,
        action_items=list(actions.values())[:8],
        calendar_events=events[:5],
        tags=tags,
    )
