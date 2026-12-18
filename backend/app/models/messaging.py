from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import text, BigInteger, DateTime, ForeignKey, Index, LargeBinary, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Acceptance(Base):
    __tablename__ = "message_acceptances"
    __table_args__ = (
        Index("ix_operation_target", "target_message_id", "operation", "revision",
              postgresql_where=text("target_message_id IS NOT NULL")),
        Index("ix_pending_outbox", "created_at", postgresql_where=text("outbox IS NOT NULL")),
        UniqueConstraint("sender_id", "conversation_id", "client_message_id"),
        UniqueConstraint("conversation_id", "sequence"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    sender_id: Mapped[UUID]
    sender_membership_id: Mapped[UUID | None]
    conversation_id: Mapped[UUID]
    client_message_id: Mapped[UUID]
    operation: Mapped[str] = mapped_column(server_default="message.create")
    target_message_id: Mapped[UUID | None]
    source_action_id: Mapped[UUID | None]
    origin_device: Mapped[UUID | None]
    origin_generation: Mapped[int | None]
    revision: Mapped[int] = mapped_column(server_default="0")
    closed: Mapped[bool] = mapped_column(server_default="false")
    fingerprint: Mapped[bytes]
    sequence: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(DateTime(True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(True), index=True)
    # This nullable column is the transactional outbox. The payload is shared
    # by all user targets and cleared at the last user PubAck.
    outbox: Mapped[bytes | None] = mapped_column(LargeBinary)
    accepted: Mapped[bool] = mapped_column(default=False)


class Target(Base):
    __tablename__ = "message_targets"
    __table_args__ = (
        UniqueConstraint("message_id", "user_id", "device_id", "generation",
                         postgresql_nulls_not_distinct=True),
        Index("ix_target_due", "state", "retry_at"),
        Index("ix_target_device", "device_id", "generation", "state"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    message_id: Mapped[UUID] = mapped_column(
        ForeignKey("message_acceptances.id", ondelete="CASCADE"))
    user_id: Mapped[UUID]
    membership_id: Mapped[UUID]
    # NULL device identifies the user-level target and its first delivery receipt.
    device_id: Mapped[UUID | None]
    generation: Mapped[int | None]
    state: Mapped[str] = mapped_column(default="pending")
    stream_seq: Mapped[int | None] = mapped_column(BigInteger)
    scan_from: Mapped[int | None] = mapped_column(BigInteger)
    retry_at: Mapped[datetime] = mapped_column(DateTime(True), server_default=func.now())
    delivered_at: Mapped[datetime | None] = mapped_column(DateTime(True))


class KeyState(Base):
    __tablename__ = "deployment_key_state"
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    key_id: Mapped[str]
