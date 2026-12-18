from datetime import datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.messaging.models import Event, Send
from app.models import Acceptance, ConversationMember, Session, Target


class Rejected(Exception):
    pass


async def recipients(
    db: AsyncSession, request: Send, session: Session, members: list[ConversationMember],
    mid: UUID, now: datetime,
) -> tuple[list[Target], datetime]:
    # The caller holds the conversation lock across authorization and insertion.
    root = await db.get(Acceptance, request.target_message_id)
    active = {m.user_id: m.membership_id for m in members}
    if (not root or root.target_message_id or not root.origin_device
            or root.conversation_id != request.conversation_id
            or active.get(root.sender_id) != root.sender_membership_id):
        raise Rejected("access_denied")
    if root.expires_at <= now:
        raise Rejected("expired")
    uid = session.user_id
    author = uid == root.sender_id
    action = request.operation == "message.action"
    if author == action:
        raise Rejected("access_denied")
    original = list(await db.scalars(select(Target).where(Target.message_id == root.id)))
    eligible = {t.user_id for t in original if not t.device_id and
                active.get(t.user_id) == t.membership_id and t.state not in ("cancelled", "expired")}
    origin = (root.origin_device, root.origin_generation)
    device = (session.device_id, session.device_generation)
    if device != origin and not any(
        t.user_id == uid and t.membership_id == active[uid] and t.state in ("offered", "done")
        and (t.device_id, t.generation) == device for t in original
    ):
        raise Rejected("access_denied")

    versions = select(Acceptance).where(
        Acceptance.target_message_id == root.id, Acceptance.operation == "message.update")
    latest = await db.scalar(versions.order_by(Acceptance.revision.desc()).limit(1))
    if latest and latest.closed:
        raise Rejected("closed")
    revision = latest.revision if latest else 0
    if action:
        if request.revision != revision:
            raise Rejected("stale_revision")
        destinations = {root.sender_id}
    elif request.source_action_id:
        source = await db.get(Acceptance, request.source_action_id)
        if (not source or source.operation != "message.action" or source.target_message_id != root.id
                or source.sender_id not in eligible
                or source.sender_membership_id != active.get(source.sender_id)):
            raise Rejected("access_denied")
        version = await db.scalar(select(Acceptance.revision).where(
            Acceptance.target_message_id == root.id,
            Acceptance.source_action_id == source.id,
        ).order_by(Acceptance.revision.desc()).limit(1))
        if request.revision != (version or 0) + 1:
            raise Rejected("revision_conflict")
        destinations = {source.sender_id}
    else:
        if request.revision != revision + 1:
            raise Rejected("revision_conflict")
        destinations = eligible - {uid}
        if device != origin or any(t.user_id == uid and t.device_id and
                                   t.device_id != session.device_id for t in original):
            destinations.add(uid)
    return [Target(message_id=mid, user_id=user, membership_id=active[user])
            for user in destinations], root.expires_at


async def inherited_plan(db: AsyncSession, event: Event, parent: Target) -> list[Target] | None:
    """None waits for the original fan-out. Never substitute today's device list."""
    root = await db.get(Acceptance, event.target_message_id)
    if not root:
        return []
    rows = list(await db.scalars(select(Target).where(
        Target.message_id == root.id, Target.user_id == parent.user_id,
        Target.membership_id == parent.membership_id)))
    if any(not t.device_id and t.state in ("pending", "queued") for t in rows):
        return None
    devices = {(t.device_id, t.generation) for t in rows if t.device_id and
               t.state in ("pending", "queued", "offered", "done")}
    if parent.user_id == root.sender_id:
        devices.add((root.origin_device, root.origin_generation))
    if parent.user_id == event.sender_id:
        record = await db.get(Acceptance, event.id)
        devices.discard((record.origin_device, record.origin_generation))
    return [Target(message_id=event.id, user_id=parent.user_id, membership_id=parent.membership_id,
                   device_id=device, generation=generation) for device, generation in devices]
