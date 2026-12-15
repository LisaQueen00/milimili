import logging
from collections.abc import Iterable
from uuid import UUID

from app.realtime.delivery import deliver_to_user
from app.realtime.server import sio

logger = logging.getLogger(__name__)


async def notify_conversation_updated(
    conversation_id: UUID,
    user_ids: Iterable[UUID],
) -> None:
    data = {
        "conversation_id": str(conversation_id),
    }

    for user_id in set(user_ids):
        try:
            await deliver_to_user(
                sio,
                user_id,
                "conversation:updated",
                data,
            )
        except Exception:
            logger.exception(
                "Conversation update notification failed: %s",
                user_id,
            )
