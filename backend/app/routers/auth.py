import re
from app.core.client_proof import issue
from app.realtime.sessions import disconnect_invalid_sessions
from sqlalchemy import update
from app.models.device import Device
from app.services.permission_service import get_effective_permissions
from app.services.device_service import revoke
from typing import Annotated, Literal
from uuid import UUID
from sqlalchemy import select

from app.core.credentials import get_session_token
from app.core.dependencies import get_authenticated_session, get_authenticated_user
from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_db
from app.services.auth_service import authenticate_user
from app.services.session_service import create_session
from app.models.user import User
from app.models.session import Session
from datetime import datetime, timezone

from app.core.rate_limit import SlidingWindowRateLimiter
from app.realtime.sessions import disconnect_revoked_session


router = APIRouter(prefix="/auth", tags=["auth"])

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
    client_key: str | None = None
    installation_id: UUID | None = None
    management: bool = False
    username: str = Field(min_length=1, max_length=32)
    password: str = Field(min_length=1, max_length=1024)
    auth_mode: Literal["bearer"] = "bearer"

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
    response_model=TokenLoginResponse,
)
async def login(
    data: LoginRequest,
    request: Request,
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
):
    if not data.client_key:
        raise HTTPException(400, "client_upgrade_required")
    if not re.fullmatch(r"[0-9a-f]{64}", data.client_key):
        raise HTTPException(400, "invalid_client_key")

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
            data.installation_id is not None
            or locked_user.role not in {"operator", "super_admin"}
            or "user:create" not in await get_effective_permissions(db, locked_user.role)
        ):
            raise HTTPException(403, "Management session denied")
    elif not data.installation_id or data.installation_id.version != 4:
        raise HTTPException(400, "client_upgrade_required")

    token, created = await create_session(
        installation_id=data.installation_id,
        management=data.management,
        db=db,
        user_id=locked_user.id,
        client_type=data.client_type or "native",
        device_name=data.device_name,
        user_agent=request.headers.get("user-agent", "")[:512] or None,
    )

    created.client_key = bytes.fromhex(data.client_key)
    if created.device_id:
        await db.execute(update(Session).where(
            Session.device_id == created.device_id, Session.id != created.id,
            Session.revoked_at.is_(None), Session.client_key.is_distinct_from(created.client_key),
        ).values(revoked_at=datetime.now(timezone.utc)))
    await db.commit()
    if created.device_id:
        await disconnect_invalid_sessions(locked_user.id)

    response.headers["Cache-Control"] = "no-store"

    return TokenLoginResponse(
        token=token,
        id=str(locked_user.id),
        username=locked_user.username,
        display_name=locked_user.display_name,
        role=locked_user.role,
    )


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


@router.post("/challenge")
async def challenge(response: Response, db: Annotated[AsyncSession, Depends(get_db)],
                    token: Annotated[str | None, Depends(get_session_token)]):
    response.headers["Cache-Control"] = "no-store"
    return await issue(db, token)


@router.post("/logout")
async def logout(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db)],
    login_session: Annotated[Session, Depends(get_authenticated_session)],
):
    if login_session is not None:
        user_id = login_session.user_id
        session_id = login_session.id

        await revoke(db, login_session)
        await db.commit()

        await disconnect_revoked_session(
            user_id,
            session_id,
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

    if target_session.management or not target_session.device_id:
        raise HTTPException(404, "Device not found")
    await db.scalar(select(User.id).where(User.id == current_session.user_id).with_for_update())
    now = datetime.now(timezone.utc)
    await db.execute(update(Device).where(
        Device.id == target_session.device_id, Device.generation == target_session.device_generation
    ).values(disabled_at=now))
    await db.execute(update(Session).where(
        Session.device_id == target_session.device_id,
        Session.device_generation == target_session.device_generation,
        Session.revoked_at.is_(None)
    ).values(revoked_at=now))
    await db.commit()
    await disconnect_invalid_sessions(current_session.user_id)

    response.headers["Cache-Control"] = "no-store"

    return {"message": "Session revoked successfully"}
