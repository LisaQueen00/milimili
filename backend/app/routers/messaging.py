from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response, Body
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import config
from app.core.config import ALLOW_LOCAL_HTTP, SOCKET_PROTOCOL
from app.core.dependencies import get_authenticated_session
from app.db.session import get_db
from app.messaging.receipts import receipt, visible_messages
from app.messaging.service import authenticated, Rejected
from app.models import Acceptance, Session, Target
from app.services.chat_key_service import load_key

router = APIRouter()


async def reader(
    request: Request, response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    session: Annotated[Session, Depends(get_authenticated_session)],
) -> UUID:
    if request.url.scheme != "https" and not (
        ALLOW_LOCAL_HTTP and request.url.hostname in ("localhost", "127.0.0.1")
        and request.client and request.client.host in ("127.0.0.1", "::1")
    ):
        raise HTTPException(403, "HTTPS required")
    response.headers["Cache-Control"] = "no-store"
    try:
        await authenticated(db, session.id, "chat:read")
        await db.commit()
    except Rejected:
        raise HTTPException(403, "Access denied") from None
    return session.user_id


@router.post("/auth/chat-key")
async def chat_key(uid: Annotated[UUID, Depends(reader)]) -> dict[str, str | int | dict[str, int]]:
    key_id, key = await load_key()
    result = {"socket_protocol": SOCKET_PROTOCOL, "key_id": key_id, "key": key, "user_id": str(uid)}
    if config.RESOURCE_ROOT:
        result["resource_limits"] = dict(
            format_version=config.RESOURCE_FORMAT, chunk_size=config.RESOURCE_CHUNK_BYTES,
            max_file_size=config.RESOURCE_MAX_BYTES, max_resources_per_message=config.RESOURCE_REFERENCES,
        )
    return result


@router.post("/messages/receipts")
async def receipts(
    uid: Annotated[UUID, Depends(reader)],
    ids: Annotated[list[UUID], Body(max_length=100)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> list[dict[str, str]]:
    rows = await db.execute(select(Acceptance, Target).join(Target).where(
        Acceptance.id.in_(visible_messages(uid)), Acceptance.id.in_(ids),
        Target.device_id.is_(None), Target.delivered_at.is_not(None)))
    return [receipt(record, row) for record, row in rows]
