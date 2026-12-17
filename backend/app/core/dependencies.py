from collections.abc import Callable
from typing import Annotated

from fastapi import Depends, HTTPException, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.credentials import get_session_token
from app.db.session import get_db
from app.models.session import Session
from app.models.user import User
from app.services.device_service import touch_device
from app.services.permission_service import get_effective_permissions
from app.services.session_service import (
    SESSION_LIFETIME_DAYS,
    get_session_by_token,
    touch_session_activity,
)


async def get_authenticated_session(
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: Annotated[
        str | None,
        Depends(get_session_token),
    ],
) -> Session:
    if token is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )

    login_session = await get_session_by_token(db, token)

    if login_session is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )

    user = await db.get(User, login_session.user_id)

    if user is None or user.status != "active":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Not authenticated",
        )

    if login_session.management:
        if (
            request.method != "POST"
            or request.scope["route"].path != "/users"
            or not request.headers.get("authorization")
        ):
            raise HTTPException(403, "Restricted session")
    else:
        await touch_device(db, login_session)
        await db.commit()

    return login_session


async def get_authenticated_user(
    login_session: Annotated[
        Session,
        Depends(get_authenticated_session),
    ],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> User:
    user = await db.get(User, login_session.user_id)

    return user


def require_permission(permission: str) -> Callable:
    async def check_permission(
        user: Annotated[User, Depends(get_authenticated_user)],
        db: Annotated[AsyncSession, Depends(get_db)],
    ) -> User:
        permissions = await get_effective_permissions(
            db,
            user.role,
        )

        if permission not in permissions:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Permission denied",
            )

        return user

    return check_permission


async def refresh_session_on_activity(
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    login_session: Annotated[
        Session,
        Depends(get_authenticated_session),
    ],
    token: Annotated[
        str | None,
        Depends(get_session_token),
    ],
) -> None:
    renewed = await touch_session_activity(
        db,
        login_session,
    )

    if not renewed:
        return

    await db.commit()

    if request.headers.get("authorization") is not None:
        return

    if token is None:
        return

    response.set_cookie(
        key="milimili_session",
        value=token,
        max_age=SESSION_LIFETIME_DAYS * 24 * 60 * 60,
        httponly=True,
        secure=True,
        samesite="lax",
        path="/",
    )