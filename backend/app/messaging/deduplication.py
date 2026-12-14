from collections import OrderedDict
from time import monotonic
from uuid import UUID

from app.messaging.models import Message


class DeduplicationManager:
    def __init__(
        self,
        ttl: float = 300,
        max_entries: int = 10000,
    ):
        self._ttl = ttl
        self._max_entries = max_entries
        self._records: OrderedDict[
            tuple[UUID, UUID, UUID],
            tuple[float, Message],
        ] = OrderedDict()

    def _key(self, message: Message):
        return (
            message.sender_id,
            message.conversation_id,
            message.client_message_id,
        )

    def cleanup(self):
        now = monotonic()

        while self._records:
            key, (created_at, _) = next(
                iter(self._records.items())
            )

            if now - created_at < self._ttl:
                break

            del self._records[key]

    def get(self, message: Message) -> Message | None:
        self.cleanup()

        record = self._records.get(self._key(message))

        if record is None:
            return None

        return record[1]

    def remember(self, message: Message):
        self.cleanup()

        key = self._key(message)

        self._records[key] = (
            monotonic(),
            message,
        )
        self._records.move_to_end(key)

        while len(self._records) > self._max_entries:
            self._records.popitem(last=False)


deduplication_manager = DeduplicationManager()