from uuid import UUID

from sqlalchemy import select, update

from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.cleanup import address, eligible, lock_route
from app.messaging.mailbox.jetstream import STREAM, Mailboxes
from app.messaging.models import Event
from app.models import Acceptance, Target
from nats.js.errors import NotFoundError


async def recover_sequence(
    broker: Mailboxes, row: Target, cursor: int | None, start: int,
) -> int | None:
    """Return the previously published sequence, None if absent, -1 to resume."""
    box = address(row)
    seq = None
    for _ in range(64):
        if not cursor or cursor >= start:
            break
        try:
            stored = await broker.js.get_msg(STREAM, seq=cursor, subject=box.subject, next=True)
        except NotFoundError:
            break
        if Event.model_validate_json(stored.data).id == row.message_id:
            seq = stored.seq
            break
        cursor = stored.seq + 1
    else:
        async with AsyncSessionLocal.begin() as db:
            await db.execute(update(Target).where(Target.id == row.id).values(scan_from=cursor))
        return -1
    return seq


async def publish(broker: Mailboxes, tid: UUID, data: bytes) -> bool:
    # Record a lower sequence bound before IO. After an ambiguous publish, search
    # that subject before retrying, even outside the broker deduplication window.
    event = Event.model_validate_json(data)
    start = (await broker.js.stream_info(STREAM)).state.last_seq + 1
    async with AsyncSessionLocal.begin() as db:
        await lock_route(db, event.id)
        row = await db.get(Target, tid, with_for_update=True)
        if not row or row.state != "pending":
            return True
        if not await eligible(db, row):
            row.state = "cancelled"
            return True
        cursor = row.scan_from
        row.scan_from = cursor or start
    box = address(row)
    seq = await recover_sequence(broker, row, cursor, start)
    if seq == -1:
        return False
    if seq is None:
        method = broker.publish if row.device_id else broker.admit
        ack = await method(box, row.message_id, data)
        if not ack:
            return False
        seq = ack.seq
    async with AsyncSessionLocal.begin() as db:
        target = await db.get(Target, tid, with_for_update=True)
        if target:
            target.stream_seq = seq
            target.scan_from = None
            if target.state == "pending":
                # Sender devices were frozen at acceptance, even if all have since left.
                sync = not event.target_message_id and target.device_id is None and target.user_id == event.sender_id
                target.state = "planned" if sync else "queued"
    return True


async def flush(broker: Mailboxes, mid: UUID) -> None:
    async with AsyncSessionLocal() as db:
        record = await db.get(Acceptance, mid)
        if not record or not record.outbox:
            return
        pending = list(await db.scalars(select(Target.id).where(
            Target.message_id == mid, Target.device_id.is_(None), Target.state == "pending",
        ).limit(32)))
    for tid in pending:
        if not await publish(broker, tid, record.outbox):
            return
    async with AsyncSessionLocal.begin() as db:
        record = await db.get(Acceptance, mid, with_for_update=True)
        states = list(await db.scalars(select(Target.state).where(
            Target.message_id == mid, Target.device_id.is_(None))))
        if "pending" not in states:
            record.outbox = None
            record.accepted = any(s in {"queued", "planned", "done"} for s in states)
