from app.services.permission_service import get_effective_permissions
from app.services.device_service import revoke
from typing import Annotated, Literal
from uuid import UUID
from sqlalchemy import select
from app.core.config import ALLOWED_ORIGINS

from app.core.credentials import get_session_token
from app.core.dependencies import get_authenticated_session, get_authenticated_user
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.services.auth_service import authenticate_user
from app.services.session_service import create_session, get_session_by_token
from app.models.user import User
from app.models.session import Session
from datetime import datetime, timezone

from app.core.rate_limit import SlidingWindowRateLimiter
from app.realtime.sessions import disconnect_revoked_session


router = APIRouter(prefix="/auth", tags=["auth"])

SESSION_SECONDS = 90 * 24 * 60 * 60
login_limiter = SlidingWindowRateLimiter(
    max_attempts=10,
    window_seconds=60,
)

global_login_limiter = SlidingWindowRateLimiter(
    max_attempts=30,
    window_seconds=60,
    max_keys=1,
)

class LoginRequest(BaseModel):
    installation_id: UUID | None = None
    management: bool = False
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=1024)
    auth_mode: Literal["cookie", "bearer"] = "cookie"

    client_type: Literal["web", "native", "mobile"] | None = None
    device_name: str | None = Field(
        default=None,
        min_length=1,
        max_length=128,
    )


class LoginResponse(BaseModel):
    id: str
    username: str
    display_name: str
    role: str

class TokenLoginResponse(LoginResponse):
    token: str
    token_type: Literal["Bearer"] = "Bearer"

class SessionInfo(BaseModel):
    id: UUID
    client_type: str
    device_name: str | None
    user_agent: str | None
    created_at: datetime
    last_active_at: datetime
    expires_at: datetime
    is_current: bool


@router.post(
    "/login",
    response_model=TokenLoginResponse | LoginResponse,
)
async def login(
    data: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    if (
        data.auth_mode == "cookie"
        and request.headers.get("origin") not in ALLOWED_ORIGINS
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Origin not allowed",
        )
    # 统一大小写，避免同一用户名绕过计数
    rate_limit_key = data.username.casefold()

    # 先检查全局额度，控制整个进程的认证计算负担
    if not await global_login_limiter.allow("all_logins"):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Login temporarily unavailable. Please try again later.",
            headers={"Retry-After": "60"},
        )

    # 再检查单个用户名的额度
    if not await login_limiter.allow(rate_limit_key):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many login attempts. Please try again later.",
            headers={"Retry-After": "60"},
        )

    user = await authenticate_user(
        db,
        data.username,
        data.password,
    )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    # 保存刚刚通过密码验证的哈希版本
    authenticated_hash = user.password_hash

    # 锁定用户行，并强制刷新 ORM 中已有的 User 数据
    locked_user = await db.scalar(
        select(User)
        .where(User.id == user.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )

    # 重新确认账户仍然有效，密码也没有被重置
    if (
        locked_user is None
        or locked_user.status != "active"
        or locked_user.password_hash != authenticated_hash
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid username or password",
        )

    if data.management:
        if (
            data.auth_mode != "bearer"
            or data.installation_id is not None
            or locked_user.role not in {"operator", "super_admin"}
            or "user:create" not in await get_effective_permissions(db, locked_user.role)
        ):
            raise HTTPException(403, "Management session denied")
    elif not data.installation_id or data.installation_id.version != 4:
        raise HTTPException(400, "client_upgrade_required")

    token, _ = await create_session(
        installation_id=data.installation_id,
        management=data.management,
        db=db,
        user_id=locked_user.id,
        client_type=data.client_type or (
            "web" if data.auth_mode == "cookie" else "native"
        ),
        device_name=data.device_name,
        user_agent=request.headers.get("user-agent", "")[:512] or None,
    )

    await db.commit()

    response.headers["Cache-Control"] = "no-store"

    user_data = LoginResponse(
        id=str(locked_user.id),
        username=locked_user.username,
        display_name=locked_user.display_name,
        role=locked_user.role,
    )

    if data.auth_mode == "bearer":
        return TokenLoginResponse(
            **user_data.model_dump(),
            token=token,
        )

    response.set_cookie(
        key="milimili_session",
        value=token,
        max_age=SESSION_SECONDS,
        httponly=True,
        secure=True,
        samesite="lax",
        path="/",
    )

    return user_data


@router.get("/me", response_model=LoginResponse)
async def get_current_user(
    user: Annotated[User, Depends(get_authenticated_user)],
):
    return LoginResponse(
        id=str(user.id),
        username=user.username,
        display_name=user.display_name,
        role=user.role,
    )


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    token: Annotated[
        str | None,
        Depends(get_session_token),
    ],
):
    if token is not None:
        login_session = await get_session_by_token(db, token)

        if login_session is not None:
            user_id = login_session.user_id
            session_id = login_session.id

            await revoke(db, login_session)
            await db.commit()

            await disconnect_revoked_session(
                user_id,
                session_id,
            )

    if request.headers.get("authorization") is None:
        response.delete_cookie(
            key="milimili_session",
            path="/",
            httponly=True,
            secure=True,
            samesite="lax",
        )

    response.headers["Cache-Control"] = "no-store"

    return {"message": "Logged out successfully"}

@router.get("/sessions", response_model=list[SessionInfo])
async def list_sessions(
    db: Annotated[AsyncSession, Depends(get_db)],
    current_session: Annotated[
        Session,
        Depends(get_authenticated_session),
    ],
):
    now = datetime.now(timezone.utc)

    result = await db.scalars(
        select(Session)
        .where(
            Session.user_id == current_session.user_id,
            Session.management.is_(False),
            Session.revoked_at.is_(None),
            Session.expires_at > now,
        )
        .order_by(Session.created_at.desc())
    )

    sessions = result.all()

    return [
        SessionInfo(
            id=session.id,
            client_type=session.client_type,
            device_name=session.device_name,
            user_agent=session.user_agent,
            created_at=session.created_at,
            last_active_at=session.last_active_at,
            expires_at=session.expires_at,
            is_current=session.id == current_session.id,
        )
        for session in sessions
    ]


@router.delete("/sessions/{session_id}")
async def revoke_session(
    session_id: UUID,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db)],
    current_session: Annotated[
        Session,
        Depends(get_authenticated_session),
    ],
    response: Response,
):
    target_session = await db.scalar(
        select(Session).where(
            Session.id == session_id,
            Session.user_id == current_session.user_id,
        )
    )

    if target_session is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Session not found",
        )

    target_user_id = target_session.user_id
    target_session_id = target_session.id

    if target_session.revoked_at is None:
        await revoke(db, target_session)
        await db.commit()

    await disconnect_revoked_session(
        target_user_id,
        target_session_id,
    )

    if (
        target_session.id == current_session.id
        and request.headers.get("authorization") is None
    ):
        response.delete_cookie(
            key="milimili_session",
            path="/",
            httponly=True,
            secure=True,
            samesite="lax",
        )

    response.headers["Cache-Control"] = "no-store"

    return {"message": "Session revoked successfully"}