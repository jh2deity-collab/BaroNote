from collections.abc import AsyncIterator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from app.config import get_settings
from app.models import Base

engine = create_async_engine(get_settings().database_url)
SessionLocal = async_sessionmaker(engine, expire_on_commit=False)

# Columns added after the first release. create_all() does not alter existing tables, so add them here.
_ADDED_COLUMNS = {"sessions": {"client_ref": "VARCHAR(64)", "embedding_blob": "BLOB"}}


async def init_db() -> None:
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if conn.dialect.name != "sqlite":  # PRAGMA-based check is SQLite-only; other databases need a real migration tool
            return
        for table, columns in _ADDED_COLUMNS.items():
            existing = {row[1] for row in (await conn.execute(text(f"PRAGMA table_info({table})"))).all()}
            for name, sql_type in columns.items():
                if existing and name not in existing:
                    await conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}"))
        await _migrate_embeddings(conn)


async def _migrate_embeddings(conn) -> None:
    """One-time: convert legacy JSON embeddings to the compact binary form used by search."""
    import json

    from app.services.search_service import pack_embedding

    rows = (
        await conn.execute(text("SELECT id, embedding FROM sessions WHERE embedding_blob IS NULL AND embedding IS NOT NULL"))
    ).all()
    for session_id, raw in rows:
        vector = json.loads(raw) if isinstance(raw, str) else raw
        await conn.execute(
            text("UPDATE sessions SET embedding_blob = :blob, embedding = NULL WHERE id = :id"),
            {"blob": pack_embedding(vector), "id": session_id},
        )


async def get_db() -> AsyncIterator[AsyncSession]:
    async with SessionLocal() as session:
        yield session
