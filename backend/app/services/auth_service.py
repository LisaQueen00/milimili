import asyncio

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password, verify_password
from app.models.user import User

# 启动时生成一次虚拟密码哈希，避免每次请求重复生成
DUMMY_PASSWORD_HASH = hash_password(
    "milimili-dummy-password-not-for-login"
)

async def authenticate_user(
    db: AsyncSession,
    username: str,
    password: str,
) -> User | None:
    user = await db.scalar(
        select(User).where(User.username == username)
    )

    password_hash = (
        user.password_hash
        if user is not None
        else DUMMY_PASSWORD_HASH
    )

    password_valid = await asyncio.to_thread(
        verify_password,
        password,
        password_hash,
    )

    if user is None or not password_valid:
        return None

    if user.status != "active":
        return None

    return user