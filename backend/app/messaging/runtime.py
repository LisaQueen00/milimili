import asyncio
import logging
from time import monotonic
from datetime import timedelta
from uuid import UUID

import nats
from sqlalchemy import func, select, update
from sqlalchemy.exc import SQLAlchemyError

from app.core import config
from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.cleanup import clean_broker, sweep
from app.messaging.mailbox.dispatcher import dispatch
from app.messaging.mailbox.jetstream import Mailbox, Mailboxes, STREAM, configuration
from app.messaging.outbox import flush
from app.messaging.service import Rejected
from app.models import Acceptance, Device, Session, Target
from app.realtime.consumer import connections
from app.services.device_service import expire_devices, touch_device

log = logging.getLogger(__name__)
ERRORS = (SQLAlchemyError, nats.errors.Error, TimeoutError, Rejected, OSError, ValueError)


async def maintain() -> None:
    from app.realtime.auth import validate_connection_session
    from app.realtime.server import sio

    async with AsyncSessionLocal.begin() as db:
        await expire_devices(db)
    for sid, _ in list(sio.manager.get_participants("/", None)):
        try:
            identity = await sio.get_session(sid)
        except KeyError:
            continue
        session_id = UUID(identity["session_id"])
        if not await validate_connection_session(UUID(identity["user_id"]), session_id):
            await sio.disconnect(sid)
            continue
        async with AsyncSessionLocal.begin() as db:
            session = await db.get(Session, session_id)
            if session:
                await touch_device(db, session)
    await sweep()


async def pull(broker: Mailboxes, box: Mailbox) -> None:
    from app.realtime.server import sio

    sub = await broker.subscribe(box)
    try:
        try:
            batch = await sub.fetch(16, timeout=.25)
        except nats.errors.TimeoutError:
            return
        for msg in batch:
            try:
                done = (await dispatch(broker, box, msg) if box.generation is None
                        else await connections.offer(sio, box, msg))
                if done:
                    await msg.ack_sync(timeout=2)
                elif box.generation is None:
                    await msg.nak(delay=3)
            except ERRORS as error:
                log.warning("Mailbox %s deferred: %s", box.subject, type(error).__name__)
                if not msg.is_acked:
                    await msg.nak(delay=5)
    finally:
        await sub.unsubscribe()


async def run_batch(broker: Mailboxes, offset: int) -> int:
    async with AsyncSessionLocal() as db:
        # Do not poll mailboxes for users who have not enabled a device.
        active = select(Device.id).where(
            Device.user_id == Target.user_id, Device.disabled_at.is_(None)).exists()
        priority = func.bool_or(Target.state == "planned")
        users = list(await db.scalars(select(Target.user_id).where(
            Target.device_id.is_(None), Target.state.in_(("queued", "planned")),
            (active | (Target.state == "planned")), Target.retry_at <= func.now(),
        ).group_by(Target.user_id).order_by(priority.desc(), func.min(Target.retry_at)).limit(8)))
        pending = list(await db.scalars(select(Target.message_id).where(
            Target.device_id.is_(None), Target.state == "pending",
            Target.retry_at <= func.now(),
        ).group_by(Target.message_id).order_by(func.min(Target.retry_at)).limit(16)))
        # A crash or a cancellation may leave only the final outbox clear outstanding.
        unfinished = select(Target.id).where(
            Target.message_id == Acceptance.id, Target.device_id.is_(None),
            Target.state == "pending").exists()
        pending.extend(await db.scalars(select(Acceptance.id).where(
            Acceptance.outbox.is_not(None), ~unfinished,
        ).limit(8)))
        ready = set(await db.execute(select(Target.device_id, Target.generation).where(
            Target.device_id.in_([b.owner for b in connections.online]),
            Target.state.in_(("queued", "offered")),
        ).distinct())) if connections.online else set()
    boxes = [b for b in connections.online if (b.owner, b.generation) in ready]
    if boxes:
        offset %= len(boxes)
        boxes = (boxes[offset:] + boxes[:offset])[:16]
    if not users and not pending and not boxes:
        return 0
    state = (await broker.js.stream_info(STREAM)).state
    high = (state.messages >= config.STREAM_COUNT * config.WATERMARK or
            state.bytes >= config.STREAM_BYTES * config.WATERMARK)
    if high:
        users = users[:1]
    if high and pending:
        async with AsyncSessionLocal.begin() as db:
            await db.execute(update(Target).where(
                Target.message_id == pending[0], Target.device_id.is_(None),
                Target.state == "pending",
            ).values(retry_at=func.now() + timedelta(seconds=3)))
    if users:
        async with AsyncSessionLocal.begin() as db:
            await db.execute(update(Target).where(
                Target.user_id.in_(users), Target.device_id.is_(None),
                Target.state.in_(("queued", "planned")),
            ).values(retry_at=func.now() + timedelta(seconds=2 if high else .25)))
    async def produce() -> None:
        if not pending:
            return
        # Bound outstanding DB work and prioritize device delivery at high water.
        for i in range(0, 1 if high else len(pending), 4):
            batch = pending[i:i + (1 if high else 4)]
            completed = await asyncio.gather(
                *(flush(broker, mid) for mid in batch), return_exceptions=True,
            )
            for result in completed:
                if isinstance(result, BaseException):
                    raise result
    # Always let consumers release capacity even if one publish fails.
    results = await asyncio.gather(
        *(pull(broker, box) for box in boxes),
        *(pull(broker, Mailbox(uid)) for uid in users), produce(), return_exceptions=True,
    )
    for result in results:
        if isinstance(result, BaseException):
            raise result
    return offset + len(boxes) if boxes else int(bool(users or (pending and not high)))


async def cleanup_loop() -> None:
    nc = None
    last = 0
    offset = 0
    delay = 1
    try:
        while True:
            try:
                connections.wake.clear()
                if monotonic() - last > 30 or not last:
                    await maintain()
                    last = monotonic()
                if not nc or nc.is_closed:
                    nc = await nats.connect(config.NATS_URL, token=config.NATS_TOKEN,
                                            allow_reconnect=False, connect_timeout=2)
                    broker = Mailboxes(nc.jetstream(), configuration(
                        config.STREAM_COUNT, config.STREAM_BYTES, config.DEDUP_WINDOW,
                    ), config.ACK_WAIT)
                    try:
                        await broker.ensure()
                    except Exception:
                        await nc.close()
                        raise
                await clean_broker(broker)
                offset = await run_batch(broker, offset)
                delay = 1
                try:
                    await asyncio.wait_for(connections.wake.wait(), .05 if offset else .5)
                except TimeoutError:
                    pass
            except (*ERRORS, RuntimeError) as error:
                log.warning("Mailbox recovery: %s", type(error).__name__)
                await asyncio.sleep(delay)
                delay = min(30, delay * 2)
    finally:
        if nc:
            await nc.close()
