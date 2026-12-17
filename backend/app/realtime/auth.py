from app.services.device_service import current_device, touch_device
from http.cookies import SimpleCookie
from uuid import UUID
from app.core.config import ALLOWED_ORIGINS

from app.db.session import AsyncSessionLocal
from app.models.user import User
from app.models.session import Session
from app.services.session_service import get_session_by_token

from datetime import datetime, timezone


async def authenticate_connection(
    environ: dict,
    auth: dict | None = None,
) -> tuple[UUID, UUID] | None:
    if auth is not None and not isinstance(auth, dict):
        return None

    if auth is not None and "token" in auth:
        token = auth["token"]

        if (
            not isinstance(token, str)
            or not token
            or any(char.isspace() for char in token)
        ):
            return None
    else:
        if environ.get("HTTP_ORIGIN") not in ALLOWED_ORIGINS:
            return None

        cookie = SimpleCookie()
        cookie.load(environ.get("HTTP_COOKIE", ""))

        session_cookie = cookie.get("milimili_session")

        if session_cookie is None or not session_cookie.value:
            return None

        token = session_cookie.value

    async with AsyncSessionLocal() as db:
        login_session = await get_session_by_token(
            db,
            token,
        )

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