import asyncio
import logging
from dataclasses import dataclass
from uuid import UUID

from nats.js import JetStreamContext
from nats.js.api import (
    AckPolicy, ConsumerConfig, DiscardPolicy, PubAck, RetentionPolicy,
    StorageType, StreamConfig,
)
from nats.js.errors import NotFoundError

from app.core.config import WATERMARK

log = logging.getLogger(__name__)
STREAM = "MILIMILI_MAILBOX"


@dataclass(frozen=True)
class Mailbox:
    owner: UUID
    generation: int | None = None

    @property
    def subject(self) -> str:
        if self.generation is None:
            return f"user.{self.owner}"
        if self.generation < 1:
            raise ValueError("Invalid device generation")
        return f"device.{self.owner}.{self.generation}"

    def publish_id(self, message_id: UUID) -> str:
        return f"{message_id}:{self.subject.replace('.', ':')}"

    @property
    def durable(self) -> str:
        return self.subject.replace(".", "_")


def configuration(
    max_msgs: int = 500_000, max_bytes: int = 1 << 30,
    window: float = 600,
) -> StreamConfig:
    return StreamConfig(
        name=STREAM, subjects=["user.*", "device.*.*"],
        retention=RetentionPolicy.WORK_QUEUE, storage=StorageType.FILE,
        num_replicas=1, max_msgs=max_msgs, max_bytes=max_bytes,
        max_msg_size=65536, max_age=30 * 86400, duplicate_window=window,
        discard=DiscardPolicy.NEW,
    )


class Mailboxes:
    def __init__(
        self, js: JetStreamContext, config: StreamConfig, ack_wait: float = 60,
    ) -> None:
        self.js = js
        self.config = config
        self.ack_wait = ack_wait
        self._admission = asyncio.Lock()

    async def ensure(self) -> None:
        try:
            info = await self.js.stream_info(STREAM)
        except NotFoundError:
            info = await self.js.add_stream(config=self.config)
        for key in ("subjects", "retention", "storage", "discard", "max_age",
                    "max_msgs", "max_bytes", "max_msg_size", "num_replicas",
                    "duplicate_window"):
            if getattr(info.config, key) != getattr(self.config, key):
                raise RuntimeError(f"Unexpected mailbox setting: {key}")

    async def publish(
        self, box: Mailbox, message_id: UUID, data: bytes,
    ) -> PubAck:
        key = box.publish_id(message_id)
        return await self.js.publish(
            box.subject, data, headers={"Nats-Msg-Id": key}, stream=STREAM,
        )

    async def admit(self, box: Mailbox, message_id: UUID, data: bytes) -> PubAck | None:
        if box.generation is not None:
            raise ValueError("User mailbox required")
        async with self._admission:
            state = (await self.js.stream_info(STREAM)).state
            if (state.messages + 1 > self.config.max_msgs * WATERMARK
                    or state.bytes + len(data) + 512 > self.config.max_bytes * WATERMARK):
                return None
            return await self.publish(box, message_id, data)

    async def subscribe(self, box: Mailbox) -> JetStreamContext.PullSubscription:
        return await self.js.pull_subscribe(
            box.subject, stream=STREAM, durable=box.durable,
            config=ConsumerConfig(
                durable_name=box.durable, filter_subject=box.subject,
                ack_policy=AckPolicy.EXPLICIT, ack_wait=self.ack_wait,
                max_ack_pending=64, inactive_threshold=7 * 86400,
            ),
        )

    async def remove(self, box: Mailbox, seq: int, message_id: UUID) -> None:
        try:
            stored = await self.js.get_msg(STREAM, seq=seq)
            # A restored stream may reuse a sequence, even on the same subject.
            key = (stored.headers or {}).get("Nats-Msg-Id")
            if stored.subject != box.subject or key != box.publish_id(message_id):
                log.warning("Ignoring stale mailbox pointer at sequence %d", seq)
                return
            await self.js.delete_msg(STREAM, seq)
        except NotFoundError:
            pass
