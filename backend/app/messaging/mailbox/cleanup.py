from datetime import timedelta
from uuid import UUID

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import RETENTION_DAYS
from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.jetstream import STREAM, Mailbox, Mailboxes
from app.models import Acceptance, Conversation, ConversationMember, Device, Target, User
from app.services.device_service import INACTIVITY

ACTIVE = ("pending", "queued", "planned", "offered")
ENDED = ("done", "cancelled", "expired", "discarded_by_local_policy",
         "discarded_by_history_policy", "rejected_invalid_content")


def address(target: Target) -> Mailbox:
    return Mailbox(target.device_id or target.user_id, target.generation)


async def cancel_user(db: AsyncSession, uid: UUID) -> None:
    await db.execute(update(Target).where(
        Target.user_id == uid, Target.state.in_(ACTIVE),
    ).values(state="cancelled"))


async def lock_route(db: AsyncSession, mid: UUID) -> None:
    # Use conversation -> principals -> targets order, matching membership mutations.
    await db.scalar(select(Conversation.id).join(
        Acceptance, Acceptance.conversation_id == Conversation.id
    ).where(Acceptance.id == mid).with_for_update(read=True, of=Conversation))


async def eligible(db: AsyncSession, target: Target) -> bool:
    if target.state not in ACTIVE:
        return False
    return await valid_route(db, target)


async def valid_route(db: AsyncSession, target: Target) -> bool:
    stmt = (select(Acceptance.id).join(Conversation, Conversation.id == Acceptance.conversation_id)
            .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
            .join(User, User.id == ConversationMember.user_id)
            .where(Acceptance.id == target.message_id, Acceptance.expires_at > func.now(),
                   Conversation.status == "active", User.id == target.user_id,
                   User.status == "active", ConversationMember.membership_id == target.membership_id))
    if target.device_id:
        stmt = stmt.join(Device, Device.user_id == User.id).where(
            Device.id == target.device_id, Device.generation == target.generation,
            Device.disabled_at.is_(None), Device.last_active_at > func.now() - INACTIVITY)
    if not await db.scalar(stmt.with_for_update(read=True)):
        return False
    event = await db.get(Acceptance, target.message_id)
    if not event.target_message_id:
        return True
    return bool(await db.scalar(select(ConversationMember.user_id).join(User).where(
        ConversationMember.conversation_id == event.conversation_id,
        ConversationMember.user_id == event.sender_id,
        ConversationMember.membership_id == event.sender_membership_id,
        User.status == "active").with_for_update(read=True)))


async def sweep() -> None:
    async with AsyncSessionLocal.begin() as db:
        expired = select(Acceptance.id).where(Acceptance.expires_at <= func.now())
        await db.execute(update(Acceptance).where(
            Acceptance.expires_at <= func.now(), Acceptance.outbox.is_not(None)
        ).values(outbox=None))
        await db.execute(update(Target).where(
            Target.state.in_(ACTIVE), Target.message_id.in_(expired)
        ).values(state="expired"))
        membership = (select(ConversationMember.user_id)
                      .join(Conversation).where(Conversation.status == "active",
                      ConversationMember.membership_id == Target.membership_id).exists())
        device = select(Device.id).where(
            Device.id == Target.device_id, Device.generation == Target.generation,
            Device.disabled_at.is_(None), Device.last_active_at > func.now() - INACTIVITY,
        ).exists()
        await db.execute(update(Target).where(
            Target.state.in_(ACTIVE), ~membership | (Target.device_id.is_not(None) & ~device)
        ).values(state="cancelled"))
        # Cancellation can complete a pending outbox even while NATS is down.
        unfinished = select(Target.id).where(
            Target.message_id == Acceptance.id, Target.device_id.is_(None),
            Target.state == "pending").exists()
        published = select(Target.id).where(
            Target.message_id == Acceptance.id, Target.device_id.is_(None),
            Target.state.in_(("queued", "planned", "done"))).exists()
        await db.execute(update(Acceptance).where(
            Acceptance.outbox.is_not(None), ~unfinished
        ).values(outbox=None, accepted=published).execution_options(synchronize_session=False))
        stale = select(Acceptance.id).where(
            Acceptance.created_at < func.now() - timedelta(days=RETENTION_DAYS),
        ).limit(200)
        await db.execute(delete(Acceptance).where(Acceptance.id.in_(stale)))


async def clean_broker(broker: Mailboxes) -> None:
    from app.messaging.outbox import recover_sequence
    from app.realtime.consumer import connections

    async with AsyncSessionLocal() as db:
        rows = list(await db.scalars(select(Target).where(
            Target.state.in_(ENDED),
            Target.stream_seq.is_not(None) | Target.scan_from.is_not(None),
        ).limit(200)))
    completed = []
    for row in rows:
        box = address(row)
        seq = row.stream_seq
        if seq is None:
            end = (await broker.js.stream_info(STREAM)).state.last_seq + 1
            seq = await recover_sequence(broker, row, row.scan_from, end)
            if seq == -1:
                continue
        if seq:
            await broker.remove(box, seq, row.message_id)
        connections.inflight.pop((box, row.message_id), None)
        completed.append(row.id)
    if completed:
        async with AsyncSessionLocal.begin() as db:
            await db.execute(update(Target).where(Target.id.in_(completed))
                             .values(stream_seq=None, scan_from=None))
