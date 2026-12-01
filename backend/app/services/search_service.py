"""Semantic + keyword search across sessions.

Embeddings are hashed character n-grams (512-dim, L2-normalised). This needs no model download and
works identically on SQLite and PostgreSQL. Swap `embed()` for a real embedding model (and pgvector
for the index) when you move beyond the MVP.

Performance: transcript text is never loaded for scoring. Keyword matches are found with one database
query per keyword, and snippets are read only for the handful of results returned.
"""

from __future__ import annotations

import math
import re
import zlib
from array import array
from operator import mul
from datetime import datetime, timedelta

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Session, TranscriptSegment, utcnow
from app.schemas import SearchHit

DIM = 512
TOKEN_RE = re.compile(r"[0-9a-zA-Z가-힣]+")
STOPWORDS = {
    "the", "a", "an", "of", "to", "about", "find", "call", "where", "we", "discussed", "meeting",
    "last", "month", "지난", "달", "지난달", "그", "이", "저", "를", "을", "에서", "한", "것",
    "관련", "찾아", "줘", "통화", "회의", "논의", "했던",
}
SYNONYMS: dict[str, list[str]] = {
    "pricing": ["가격", "견적", "단가"], "price": ["가격", "단가"], "가격": ["견적", "단가"],
    "견적": ["가격", "단가"], "단가": ["가격", "견적"], "design": ["디자인", "시안"], "디자인": ["시안"],
    "interview": ["면접"], "면접": ["채용"], "채용": ["면접"], "contract": ["계약"], "계약": ["서명"],
    "meeting": ["미팅", "회의"],
}


def embed(text: str) -> list[float]:
    normalised = " ".join(text.lower().split())
    vec = [0.0] * DIM
    for n in (2, 3):
        for i in range(len(normalised) - n + 1):
            vec[zlib.crc32(normalised[i : i + n].encode("utf-8")) % DIM] += 1.0
    norm = math.sqrt(sum(v * v for v in vec)) or 1.0
    return [v / norm for v in vec]


def pack_embedding(vector: list[float]) -> bytes:
    return array("f", vector).tobytes()


def unpack_embedding(blob: bytes) -> list[float]:
    values = array("f")
    values.frombytes(blob)
    return list(values)


def cosine(a: list[float], b: list[float]) -> float:
    # Both vectors are L2-normalised, so the dot product is the cosine. map() is ~3x faster than a generator here.
    return sum(map(mul, a, b))


def session_document(title: str, summary_lines: list[str], segment_texts: list[str]) -> str:
    return "\n".join([title, *summary_lines, *segment_texts])


def _keywords(query: str) -> list[str]:
    tokens = [t for t in TOKEN_RE.findall(query.lower()) if len(t) >= 2 and t not in STOPWORDS]
    expanded = tokens + [syn for t in tokens for syn in SYNONYMS.get(t, [])]
    return list(dict.fromkeys(expanded))


def _date_window(query: str, now: datetime) -> tuple[datetime | None, datetime | None]:
    low = query.lower()
    if "지난 달" in query or "지난달" in query or "last month" in low:
        first_of_this_month = now.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        first_of_prev = (first_of_this_month - timedelta(days=1)).replace(day=1)
        return first_of_prev, first_of_this_month
    return None, None


async def _sessions_with_keyword(db: AsyncSession, keyword: str) -> set[str]:
    """Session ids whose transcript contains the keyword (case-insensitive, wildcards escaped)."""
    found = await db.scalars(
        select(TranscriptSegment.session_id)
        .where(TranscriptSegment.text.icontains(keyword, autoescape=True))
        .distinct()
    )
    return set(found)


async def search_sessions(db: AsyncSession, query: str, limit: int = 10) -> list[SearchHit]:
    query = query.strip()
    if not query:
        return []

    date_from, date_to = _date_window(query, utcnow())
    statement = select(Session.id, Session.title, Session.created_at, Session.summary, Session.embedding_blob)
    if date_from is not None:
        statement = statement.where(Session.created_at >= date_from, Session.created_at < date_to)
    rows = (await db.execute(statement)).all()
    if not rows:
        return []

    query_vec = embed(query)
    keywords = _keywords(query)
    transcript_hits = {k: await _sessions_with_keyword(db, k) for k in keywords}

    scored: list[tuple[float, float, object, float]] = []
    for row in rows:
        lines = (row.summary or {}).get("three_line_summary", [])
        head = " ".join([row.title, *lines]).lower()
        present = [k for k in keywords if k in head or row.id in transcript_hits[k]]
        lexical = len(present) / len(keywords) if keywords else 0.0
        vector = unpack_embedding(row.embedding_blob) if row.embedding_blob else embed(head)
        semantic = cosine(query_vec, vector)
        if keywords and lexical == 0.0 and semantic < 0.15:
            continue
        scored.append((lexical + 0.3 * semantic, semantic, row, lexical))
    scored.sort(key=lambda item: item[0], reverse=True)
    top = scored[:limit]

    hits: list[SearchHit] = []
    for score, _semantic, row, _lexical in top:
        snippet = await _snippet(db, row.id, keywords)
        if not snippet:
            lines = (row.summary or {}).get("three_line_summary", [])
            snippet = lines[0] if lines else row.title
        hits.append(
            SearchHit(
                session_id=row.id,
                title=row.title,
                created_at=row.created_at,
                snippet=snippet,
                score=round(score, 4),
            )
        )
    return hits


async def _snippet(db: AsyncSession, session_id: str, keywords: list[str]) -> str | None:
    """The first utterance in this session that mentions a keyword (one small query per result)."""
    if not keywords:
        return None
    row = (
        await db.execute(
            select(TranscriptSegment.text)
            .where(
                TranscriptSegment.session_id == session_id,
                or_(*[TranscriptSegment.text.icontains(k, autoescape=True) for k in keywords]),
            )
            .order_by(TranscriptSegment.idx)
            .limit(1)
        )
    ).first()
    return row.text if row else None
