from app.services.device_service import disable_devices
import asyncio
import uuid
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import hash_password
from app.models.user import User
from datetime import datetime, timezone
from app.models.session import Session


class UsernameAlreadyExistsError(Exception):
    pass


async def create_member(
    db: AsyncSession,
    username: str,
    display_name: str,
    password: str,
) -> User:
    existing_user = await db.scalar(
        select(User.id).where(User.username == username)
    )

    if existing_user is not None:
        raise UsernameAlreadyExistsError(
            "Username already exists"
        )

    password_hash = await asyncio.to_thread(
        hash_password,
        password,
    )

    user = User(
        username=username,
        display_name=display_name,
        password_hash=password_hash,
        role="member",
        status="active",
    )

    db.add(user)
    await db.flush()

    return user


class UserNotFoundError(Exception):
    pass


class ProtectedAccountError(Exception):
    pass


async def disable_user(
    db: AsyncSession,
    user_id: uuid.UUID,
) -> User:
    user = await db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
    )

    if user is None or user.status == "deleted":
        raise UserNotFoundError("User not found")

    if user.role == "super_admin":
        raise ProtectedAccountError(
            "Super admin accounts cannot be disabled"
        )

    user.status = "disabled"
    from app.messaging.mailbox.cleanup import cancel_user
    await cancel_user(db, user.id)

    now = datetime.now(timezone.utc)

    await disable_devices(db, user.id)
    await db.execute(
        update(Session)
        .where(
            Session.user_id == user.id,
            Session.revoked_at.is_(None),
        )
        .values(revoked_at=now)
    )

    await db.flush()

    return user


async def reset_member_password(
    db: AsyncSession,
    user_id: uuid.UUID,
    new_password: str,
) -> User:
    user = await db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
    )

    if user is None or user.status == "deleted":
        raise UserNotFoundError("User not found")

    if user.role != "member":
        raise ProtectedAccountError(
            "This account cannot be reset through member management"
        )

    new_password_hash = await asyncio.to_thread(
        hash_password,
        new_password,
    )

    user.password_hash = new_password_hash

    await disable_devices(db, user.id)
    await db.execute(
        update(Session)
        .where(
            Session.user_id == user.id,
            Session.revoked_at.is_(None),
        )
        .values(revoked_at=datetime.now(timezone.utc))
    )

    await db.flush()

    return user


async def enable_user(
    db: AsyncSession,
    user_id: uuid.UUID,
) -> User:
    user = await db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
    )

    if user is None or user.status == "deleted":
        raise UserNotFoundError("User not found")

    if user.role == "super_admin":
        raise ProtectedAccountError(
            "Super admin status must be managed separately"
        )

    user.status = "active"

    await db.flush()

    return user


class InvalidRoleError(Exception):
    pass


async def assign_user_role(
    db: AsyncSession,
    user_id: uuid.UUID,
    new_role: str,
) -> User:
    allowed_roles = {"member", "operator"}

    if new_role not in allowed_roles:
        raise InvalidRoleError(
            "Only member and operator roles can be assigned"
        )

    user = await db.scalar(
        select(User)
        .where(User.id == user_id)
        .with_for_update()
    )

    if user is None or user.status == "deleted":
        raise UserNotFoundError("User not found")

    if user.role == "super_admin":
        raise ProtectedAccountError(
            "Super admin role cannot be changed"
        )

    if user.role == new_role:
        return user

    user.role = new_role

    await disable_devices(db, user.id)
    await db.execute(
        update(Session)
        .where(
            Session.user_id == user.id,
            Session.revoked_at.is_(None),
        )
        .values(
            revoked_at=datetime.now(timezone.utc)
        )
    )

    await db.flush()

    return user


async def list_contactable_users(
    db: AsyncSession,
    current_user_id: uuid.UUID,
) -> list[User]:
    result = await db.scalars(
        select(User)
        .where(
            User.status == "active",
            User.id != current_user_id,
        )
        .order_by(User.username)
    )

    return list(result.all())
