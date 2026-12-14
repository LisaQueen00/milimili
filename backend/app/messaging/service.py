from dataclasses import dataclass
from uuid import UUID

from app.messaging.models import Message
from app.messaging.sequence import sequence_manager
from app.messaging.deduplication import deduplication_manager
from app.messaging.receipts import receipt_manager


class MessageIDConflictError(Exception):
    pass


@dataclass
class MessageAcceptance:
    message: Message
    duplicate: bool


class MessageService:
    def accept(
        self,
        message: Message,
        recipient_ids: set[UUID],
    ) -> MessageAcceptance:

        existing = deduplication_manager.get(message)

        if existing is not None:
            if (
                existing.content != message.content
                or existing.type != message.type
            ):
                raise MessageIDConflictError

            return MessageAcceptance(
                message=existing,
                duplicate=True,
            )

        message.sequence = sequence_manager.next(
            message.conversation_id
        )

        deduplication_manager.remember(message)

        receipt_manager.register(
            message_id=message.id,
            sender_id=message.sender_id,
            conversation_id=message.conversation_id,
            recipient_ids=recipient_ids,
        )

        return MessageAcceptance(
            message=message,
            duplicate=False,
        )

    def cleanup(self) -> None:
        deduplication_manager.cleanup()
        receipt_manager.cleanup()    

message_service = MessageService()