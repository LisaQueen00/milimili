from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Conversation


async def lock_conversation(db: AsyncSession, cid: UUID) -> Conversation | None:
    return await db.scalar(select(Conversation).where(
        Conversation.id == cid, Conversation.status == "active",
    ).with_for_update())
