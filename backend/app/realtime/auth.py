from app.services.device_service import current_device, touch_device
from uuid import UUID

from app.db.session import AsyncSessionLocal
from app.models.user import User
from app.models.session import Session
from app.core.client_proof import consume
from fastapi import HTTPException

from datetime import datetime, timezone


async def authenticate_connection(
    environ: dict,
    auth: dict | None = None,
) -> tuple[UUID, UUID] | None:
    token = auth.get("token") if isinstance(auth, dict) else None
    if not isinstance(token, str) or not token or any(char.isspace() for char in token):
        return None

    async with AsyncSessionLocal() as db:
        try:
            login_session = await consume(db, token, auth.get("proof"), protocol=auth.get("protocol_version"))
        except HTTPException:
            return None

        if login_session is None or login_session.management:
            return None

        user = await db.get(User, login_session.user_id)

        if user is None or user.status != "active":
            return None

        await touch_device(db, login_session)
        await db.commit()
        return user.id, login_session.id


async def validate_connection_session(
    user_id: UUID,
    session_id: UUID,
) -> bool:
    async with AsyncSessionLocal() as db:
        login_session = await db.get(Session, session_id)

        if (
            login_session is None
            or login_session.management
            or not await current_device(db, login_session)
            or login_session.user_id != user_id
            or login_session.revoked_at is not None
            or login_session.expires_at <= datetime.now(timezone.utc)
        ):
            return False

        user = await db.get(User, user_id)

        return user is not None and user.status == "active"
