import uuid

from app.services.device_service import bind_device, current_device
from datetime import datetime, timedelta, timezone

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import (
    generate_session_token,
    hash_session_token,
)
from app.models.session import Session
from sqlalchemy import select, update



SESSION_LIFETIME_DAYS = 90


async def create_session(
    db: AsyncSession,
    user_id: uuid.UUID,
    client_type: str,
    installation_id: uuid.UUID | None,
    management: bool = False,
    device_name: str | None = None,
    user_agent: str | None = None,
) -> tuple[str, Session]:
    token = generate_session_token()
    now = datetime.now(timezone.utc)

    if management == (installation_id is not None):
        raise ValueError("Invalid session purpose")
    device = None
    if installation_id is not None:
        device = await bind_device(db, user_id, installation_id, client_type, device_name)
    login_session = Session(
        device_id=device.id if device else None,
        device_generation=device.generation if device else None,
        management=management,
        user_id=user_id,
        token_hash=hash_session_token(token),
        client_type=client_type,
        device_name=device_name,
        user_agent=user_agent,
        last_active_at=now,
        expires_at=now + timedelta(days=SESSION_LIFETIME_DAYS),
    )

    db.add(login_session)
    await db.flush()

    return token, login_session


async def get_session_by_token(
    db: AsyncSession,
    token: str,
) -> Session | None:
    token_hash = hash_session_token(token)
    now = datetime.now(timezone.utc)

    statement = select(Session).where(
        Session.token_hash == token_hash,
        Session.revoked_at.is_(None),
        Session.expires_at > now,
    )

    session = await db.scalar(statement)
    if session and not session.management and not await current_device(db, session):
        return None
    return session


SESSION_TOUCH_INTERVAL = timedelta(hours=1)


async def touch_session_activity(
    db: AsyncSession,
    login_session: Session,
) -> bool:
    now = datetime.now(timezone.utc)

    statement = (
        update(Session)
        .where(
            Session.id == login_session.id,
            Session.revoked_at.is_(None),
            Session.expires_at > now,
            Session.last_active_at <= now - SESSION_TOUCH_INTERVAL,
        )
        .values(
            last_active_at=now,
            expires_at=now + timedelta(days=SESSION_LIFETIME_DAYS),
        )
        .returning(Session.id)
    )

    result = await db.execute(statement)

    return result.scalar_one_or_none() is not None