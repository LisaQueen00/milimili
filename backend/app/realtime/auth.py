from http.cookies import SimpleCookie
from uuid import UUID

from app.db.session import AsyncSessionLocal
from app.models.user import User
from app.models.session import Session
from app.services.session_service import get_session_by_token

from datetime import datetime, timezone


async def authenticate_connection(
    environ: dict,
) -> tuple[UUID, UUID] | None:
    cookie = SimpleCookie()
    cookie.load(environ.get("HTTP_COOKIE", ""))

    session_cookie = cookie.get("milimili_session")

    if session_cookie is None or not session_cookie.value:
        return None

    async with AsyncSessionLocal() as db:
        login_session = await get_session_by_token(
            db,
            session_cookie.value,
        )

        if login_session is None:
            return None

        user = await db.get(User, login_session.user_id)

        if user is None or user.status != "active":
            return None

        return user.id, login_session.id


async def validate_connection_session(
    user_id: UUID,
    session_id: UUID,
) -> bool:
    async with AsyncSessionLocal() as db:
        login_session = await db.get(Session, session_id)

        if (
            login_session is None
            or login_session.user_id != user_id
            or login_session.revoked_at is not None
            or login_session.expires_at <= datetime.now(timezone.utc)
        ):
            return False

        user = await db.get(User, user_id)

        return user is not None and user.status == "active"