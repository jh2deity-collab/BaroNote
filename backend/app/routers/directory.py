"""Contact directory and global natural-language search (Ctrl/Cmd+K)."""

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_db
from app.models import Contact
from app.schemas import ContactIn, ContactOut, SearchHit
from app.services.search_service import search_sessions

router = APIRouter(prefix="/api", tags=["directory"])


@router.get("/search", response_model=list[SearchHit])
async def search(
    q: str = Query(min_length=1, max_length=300),
    limit: int = Query(10, ge=1, le=50),
    db: AsyncSession = Depends(get_db),
):
    return await search_sessions(db, q, limit)


@router.get("/contacts", response_model=list[ContactOut])
async def list_contacts(db: AsyncSession = Depends(get_db)):
    rows = (await db.scalars(select(Contact).order_by(Contact.name))).all()
    return [ContactOut.model_validate(r) for r in rows]


@router.post("/contacts", response_model=ContactOut, status_code=status.HTTP_201_CREATED)
async def create_contact(payload: ContactIn, db: AsyncSession = Depends(get_db)):
    if await db.scalar(select(Contact).where(Contact.name == payload.name)):
        raise HTTPException(status.HTTP_409_CONFLICT, "같은 이름의 참여자가 있습니다.")
    contact = Contact(**payload.model_dump())
    db.add(contact)
    await db.commit()
    return ContactOut.model_validate(contact)


@router.delete("/contacts/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(contact_id: str, db: AsyncSession = Depends(get_db)):
    """Remove a participant. Recordings keep their participant names; only the directory entry is removed."""
    contact = await db.get(Contact, contact_id)
    if contact is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "참여자를 찾을 수 없습니다.")
    await db.delete(contact)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

