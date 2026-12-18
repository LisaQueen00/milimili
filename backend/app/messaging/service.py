from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import config
from app.db.session import AsyncSessionLocal
from app.messaging.deduplication import fingerprint, fresh
from app.messaging.models import Event, Send
from app.messaging.operations import Rejected, recipients
from app.messaging.sequence import lock_conversation
from app.models import Acceptance, ConversationMember, Device, Session, Target, User
from app.services.device_service import INACTIVITY
from app.services.permission_service import get_effective_permissions
from app.resources.lifecycle import bind_resources


async def authenticated(db: AsyncSession, sid: UUID, permission: str) -> Session:
    session = await db.scalar(
        select(Session).join(User).join(Device, Device.id == Session.device_id).where(
            Session.id == sid, Session.management.is_(False),
            Session.revoked_at.is_(None), Session.expires_at > func.now(),
            User.status == "active", Device.user_id == User.id, Device.disabled_at.is_(None),
            Device.generation == Session.device_generation,
            Device.last_active_at > func.now() - INACTIVITY,
        ).with_for_update(read=True))
    if not session:
        raise Rejected("unauthorized")
    user = await db.get(User, session.user_id)
    if permission not in await get_effective_permissions(db, user.role):
        raise Rejected("access_denied")
    return session


async def devices(db: AsyncSession, uid: UUID) -> list[Device]:
    return list(await db.scalars(select(Device).where(
        Device.user_id == uid, Device.disabled_at.is_(None),
        Device.last_active_at > func.now() - INACTIVITY,
    ).with_for_update(read=True)))


async def reserve(db: AsyncSession, count: int, size: int = 0) -> None:
    # Serialize capacity decisions in PostgreSQL, even across overlapping requests.
    await db.execute(select(func.pg_advisory_xact_lock(64401)))
    if size:
        used, total = (await db.execute(select(
            func.count(), func.coalesce(func.sum(func.octet_length(Acceptance.outbox)), 0)
        ).where(Acceptance.outbox.is_not(None)))).one()
        if used >= config.OUTBOX_COUNT or total + size > config.OUTBOX_BYTES:
            raise Rejected("capacity")
    if (await db.scalar(select(func.count()).select_from(Target))) + count > config.TARGET_LIMIT:
        raise Rejected("capacity")


def device_target(parent: Target, device: Device) -> Target:
    return Target(message_id=parent.message_id, user_id=parent.user_id,
                  membership_id=parent.membership_id, device_id=device.id,
                  generation=device.generation)


async def accept(sid: UUID, request: Send) -> tuple[Acceptance, bool]:
    async with AsyncSessionLocal.begin() as db:
        cid = request.conversation_id
        conv = await lock_conversation(db, cid)
        session = await authenticated(db, sid, "chat:send")
        uid = session.user_id
        members = list(await db.scalars(select(ConversationMember).join(User).where(
            ConversationMember.conversation_id == cid, User.status == "active",
        ).with_for_update(read=True)))
        sender = next((m for m in members if m.user_id == uid), None)
        if not conv or not sender:
            raise Rejected("access_denied")
        client = request.client_message_id
        previous = await db.scalar(select(Acceptance).where(
            Acceptance.sender_id == uid, Acceptance.conversation_id == cid,
            Acceptance.client_message_id == client,
        ))
        digest = fingerprint(request)
        now = datetime.now(timezone.utc)
        if previous:
            if previous.sender_membership_id != sender.membership_id:
                raise Rejected("access_denied")
            if previous.fingerprint != digest:
                raise Rejected("message_id_conflict")
            if previous.expires_at <= now:
                raise Rejected("expired")
            return previous, True
        if not fresh(client, now):
            raise Rejected("invalid_or_expired_id")
        mid = uuid4()
        targets = []
        expires = now + timedelta(days=30)
        if request.target_message_id:
            targets, expires = await recipients(db, request, session, members, mid, now)
        else:
            for member in members:
                parent = Target(message_id=mid, user_id=member.user_id,
                                membership_id=member.membership_id)
                if member.user_id == uid:
                    others = [d for d in await devices(db, uid) if d.id != session.device_id]
                    if not others and len(members) > 1:
                        continue
                    targets.extend(device_target(parent, d) for d in others)
                targets.append(parent)
        if not targets:
            raise Rejected("no_recipients")
        sequence = conv.last_sequence + 1
        payload = Event(**request.model_dump(), id=mid, sender_id=uid, sequence=sequence,
                        created_at=now, expires_at=expires).model_dump_json().encode()
        await reserve(db, len(targets), len(payload))
        conv.last_sequence = sequence
        record = Acceptance(id=mid, sender_id=uid, conversation_id=cid,
                            origin_device=session.device_id, origin_generation=session.device_generation,
                            operation=request.operation, target_message_id=request.target_message_id,
                            revision=request.revision, source_action_id=request.source_action_id,
                            closed=request.closed,
                            sender_membership_id=sender.membership_id,
                            client_message_id=client, sequence=sequence, fingerprint=digest,
                            created_at=now, expires_at=expires, outbox=payload)
        db.add(record)
        await db.flush()
        db.add_all(targets)
        if request.resource_ids:
            await bind_resources(db, record, targets, request.resource_ids)
        return record, False
