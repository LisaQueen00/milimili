from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import select

from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.cleanup import lock_route, valid_route
from app.messaging.models import Confirmation
from app.messaging.service import authenticated, Rejected
from app.models import Acceptance, Conversation, ConversationMember, Target


def visible_messages(uid: UUID):
    return (select(Acceptance.id)
            .join(Conversation, Conversation.id == Acceptance.conversation_id)
            .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
            .where(Acceptance.sender_id == uid, Conversation.status == "active",
                   ConversationMember.user_id == uid,
                   ConversationMember.membership_id == Acceptance.sender_membership_id))


def receipt(message: Acceptance, row: Target) -> dict[str, str]:
    return dict(message_id=str(message.id), conversation_id=str(message.conversation_id),
                recipient_id=str(row.user_id), delivered_at=row.delivered_at.isoformat())


async def confirm(sid: UUID, ack: Confirmation) -> tuple[bool, UUID, dict[str, str] | None]:
    async with AsyncSessionLocal.begin() as db:
        await lock_route(db, ack.message_id)
        session = await authenticated(db, sid, "chat:read")
        shared = (Target.message_id == ack.message_id, Target.user_id == session.user_id)
        parent = await db.scalar(select(Target).where(
            *shared, Target.device_id.is_(None)).with_for_update())
        child = await db.scalar(select(Target).where(
            *shared, Target.device_id == session.device_id,
            Target.generation == session.device_generation).with_for_update())
        if not child or not parent or not await valid_route(db, child):
            raise Rejected("receipt_not_available")
        record = await db.get(Acceptance, ack.message_id)
        if child.state in ("done", "discarded_by_local_policy", "discarded_by_history_policy",
                           "rejected_invalid_content"):
            expected = "saved" if child.state == "done" else child.state
            if ack.outcome != expected:
                raise Rejected("receipt_not_available")
            return True, record.sender_id, None
        if child.state != "offered":
            raise Rejected("receipt_not_available")
        if ack.outcome != "saved":
            child.state = ack.outcome
            return False, record.sender_id, None
        child.state = "done"
        if not record.target_message_id and record.sender_id != child.user_id and not parent.delivered_at:
            parent.delivered_at = datetime.now(timezone.utc)
            return False, record.sender_id, receipt(record, parent)
        return False, record.sender_id, None
