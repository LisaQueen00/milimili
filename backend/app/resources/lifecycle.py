import asyncio
import logging
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import config
from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.cleanup import valid_route
from app.messaging.operations import Rejected
from app.models import Acceptance, FileDelivery, Resource, Target
from app.resources import storage

log = logging.getLogger(__name__)


def now():
    return datetime.now(timezone.utc)


async def grant_devices(db: AsyncSession, mid: UUID, targets: list[Target]):
    await db.flush()
    resources = await db.scalars(select(Resource).where(
        Resource.message_id == mid, Resource.state == "active",
        Resource.expires_at > now()).order_by(Resource.id).with_for_update())
    for resource in resources:
        db.add_all(FileDelivery(resource_id=resource.id, target_id=t.id)
                   for t in targets if t.device_id)


async def bind_resources(db: AsyncSession, record: Acceptance, targets: list[Target], ids: list[str]):
    if config.SOCKET_PROTOCOL != 4:
        raise Rejected("protocol_upgrade_required")
    rows = list(await db.scalars(select(Resource).where(
        Resource.id.in_([UUID(i) for i in ids])).order_by(Resource.id).with_for_update()))
    stamp = now()
    if len(rows) != len(ids) or any(
        r.owner_id != record.sender_id or r.state != "ready" or r.purpose != "attachment"
        or r.expires_at <= stamp or r.confirmed != r.length for r in rows
    ):
        raise Rejected("resource_unavailable")
    for row in rows:
        row.message_id = record.id
        row.state = "active"
        row.expires_at = stamp + timedelta(days=config.RESOURCE_DAYS)
    await grant_devices(db, record.id, targets)


async def delivered(db: AsyncSession, row: Resource) -> bool:
    # Unplanned users can still acquire devices. Never treat an empty plan as complete.
    pending = await db.scalar(select(Target.id).where(
        Target.message_id == row.message_id, Target.device_id.is_(None),
        Target.state.in_(("pending", "queued"))).limit(1))
    if pending:
        return False
    grants = (await db.execute(select(Target, FileDelivery.confirmed_at)
              .join(FileDelivery, FileDelivery.target_id == Target.id)
              .where(FileDelivery.resource_id == row.id))).all()
    for target, stamp in grants:
        if not stamp and target.state in ("pending", "queued", "offered", "done", "planned"):
            if await valid_route(db, target):
                return False
    return bool(grants)


async def collect(rid: UUID):
    async with AsyncSessionLocal.begin() as db:
        row = await db.get(Resource, rid, with_for_update={"skip_locked": True})
        if not row:
            return
        if row.state == "deleted":
            if row.expires_at <= now():
                await db.delete(row)
            return
        if row.state != "deleting" and row.expires_at > now():
            if row.state != "active" or not await delivered(db, row):
                return
        row.state = "deleting"
    async with AsyncSessionLocal.begin() as db:
        row = await db.get(Resource, rid, with_for_update=True)
        if row and row.state == "deleting":
            await run_in_threadpool(storage.remove, rid)
            row.state = "deleted"
            row.expires_at = now() + timedelta(hours=24)


async def sweep(orphan_check=False):
    async with AsyncSessionLocal() as db:
        due = list(await db.scalars(select(Resource.id).where(
            (Resource.expires_at <= now()) | Resource.state.in_(("active", "deleting")))))
    for rid in due:
        try:
            await collect(rid)
        except BlockingIOError:
            continue  # Open downloads retain their shared lock.
        except OSError as error:
            log.warning("Resource cleanup deferred %s %s", rid, type(error).__name__)
    if orphan_check:
        # Inventory before lookup. No writes are allowed until creation commits.
        for rid in await run_in_threadpool(storage.inventory):
            async with AsyncSessionLocal() as db:
                row = await db.get(Resource, rid)
                if not row or row.state == "deleted":
                    await run_in_threadpool(storage.remove, rid)


async def cleanup_loop():
    cycle = 0
    while True:
        try:
            await sweep(cycle % 60 == 0)
        except Exception as error:
            log.warning("Resource sweep failed %s", type(error).__name__)
        cycle += 1
        await asyncio.sleep(60)
