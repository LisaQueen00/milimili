from dataclasses import dataclass, field
from datetime import datetime, timezone
from uuid import UUID
from collections import OrderedDict
from time import monotonic

@dataclass
class MessageReceipt:
    message_id: UUID
    sender_id: UUID
    conversation_id: UUID
    recipient_ids: set[UUID]
    delivered_at: dict[UUID, datetime] = field(
        default_factory=dict
    )


class ReceiptManager:
    def __init__(
        self,
        ttl: float = 300,
        max_entries: int = 10000,
    ):
        self._ttl = ttl
        self._max_entries = max_entries

        self._receipts: OrderedDict[
            UUID, tuple[float, MessageReceipt]
        ] = OrderedDict()

    def cleanup(self):
        now = monotonic()

        while self._receipts:
            key, (created_at, _) = next(
                iter(self._receipts.items())
            )

            if now - created_at < self._ttl:
                break

            del self._receipts[key]

    def register(
        self,
        message_id: UUID,
        sender_id: UUID,
        conversation_id: UUID,
        recipient_ids: set[UUID],
    ) -> MessageReceipt:
        receipt = MessageReceipt(
            message_id=message_id,
            sender_id=sender_id,
            conversation_id=conversation_id,
            recipient_ids=set(recipient_ids) - {sender_id},
        )

        self.cleanup()

        self._receipts[message_id] = (
            monotonic(),
            receipt,
        )
        self._receipts.move_to_end(message_id)

        while len(self._receipts) > self._max_entries:
            self._receipts.popitem(last=False)

        return receipt

    def get(
        self,
        message_id: UUID,
    ) -> MessageReceipt | None:
        self.cleanup()

        record = self._receipts.get(message_id)

        if record is None:
            return None

        return record[1]

    def acknowledge(
        self,
        message_id: UUID,
        user_id: UUID,
    ) -> bool:
        receipt = self.get(message_id)

        if receipt is None:
            return False

        if user_id not in receipt.recipient_ids:
            return False

        if user_id in receipt.delivered_at:
            return False

        receipt.delivered_at[user_id] = datetime.now(
            timezone.utc
        )

        return True


receipt_manager = ReceiptManager()