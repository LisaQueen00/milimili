from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.device import Device
from app.models.session import Session
from app.models.user import User

INACTIVITY = timedelta(days=90)
TOUCH = timedelta(hours=1)


async def bind_device(
    db: AsyncSession, user_id: UUID, installation_id: UUID,
    client_type: str, name: str | None,
) -> Device:
    # The login transaction already holds the user lock.
    now = datetime.now(timezone.utc)
    device = await db.scalar(select(Device).where(
        Device.user_id == user_id, Device.installation_id == installation_id,
    ).with_for_update())
    if device is None:
        device = Device(user_id=user_id, installation_id=installation_id)
        db.add(device)
    elif device.disabled_at or device.last_active_at <= now - INACTIVITY:
        device.generation += 1
        device.disabled_at = None
        await db.execute(update(Session).where(
            Session.device_id == device.id, Session.revoked_at.is_(None),
        ).values(revoked_at=now))
    device.client_type = client_type
    device.device_name = name
    device.last_active_at = now
    await db.flush()
    return device


async def current_device(db: AsyncSession, session: Session) -> Device | None:
    return await db.scalar(select(Device).where(
        Device.id == session.device_id, Device.user_id == session.user_id,
        Device.generation == session.device_generation, Device.disabled_at.is_(None),
        Device.last_active_at > datetime.now(timezone.utc) - INACTIVITY,
    ))


async def touch_device(db: AsyncSession, session: Session) -> None:
    now = datetime.now(timezone.utc)
    await db.execute(update(Device).where(
        Device.id == session.device_id, Device.generation == session.device_generation,
        Device.disabled_at.is_(None), Device.last_active_at <= now - TOUCH,
        Device.last_active_at > now - INACTIVITY,
    ).values(last_active_at=now))


async def revoke(db: AsyncSession, session: Session) -> None:
    await db.scalar(select(User.id).where(User.id == session.user_id).with_for_update())
    now = datetime.now(timezone.utc)
    await db.refresh(session)
    if session.revoked_at:
        return
    session.revoked_at = now
    if not session.device_id or session.expires_at <= now:
        return
    device = await db.get(Device, session.device_id, with_for_update=True)
    if not device or device.generation != session.device_generation:
        return
    other = await db.scalar(select(Session.id).where(
        Session.device_id == device.id, Session.device_generation == device.generation,
        Session.id != session.id, Session.revoked_at.is_(None), Session.expires_at > now,
    ).limit(1))
    if other is None:
        device.disabled_at = now


async def disable_devices(db: AsyncSession, user_id: UUID) -> None:
    await db.execute(update(Device).where(
        Device.user_id == user_id, Device.disabled_at.is_(None),
    ).values(disabled_at=datetime.now(timezone.utc)))


async def expire_devices(db: AsyncSession) -> None:
    now = datetime.now(timezone.utc)
    ids = list(await db.scalars(select(Device.id).where(
        Device.disabled_at.is_(None), Device.last_active_at <= now - INACTIVITY,
    ).limit(200).with_for_update(skip_locked=True)))
    if ids:
        await db.execute(update(Device).where(Device.id.in_(ids)).values(disabled_at=now))
        await db.execute(update(Session).where(
            Session.device_id.in_(ids), Session.revoked_at.is_(None),
        ).values(revoked_at=now))
