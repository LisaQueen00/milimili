from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Resource(Base):
    __tablename__ = "file_resources"
    __table_args__ = (
        Index("ix_resource_due", "state", "expires_at"),
        Index("ix_resource_owner", "owner_id", "state"),
        CheckConstraint("state IN ('uploading','ready','active','deleting','deleted')"),
        CheckConstraint("purpose IN ('attachment','a2ui','persistent')"),
        CheckConstraint("size > 0 AND chunk_size > 0 AND confirmed BETWEEN 0 AND length"),
    )
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    owner_id: Mapped[UUID]
    purpose: Mapped[str]
    state: Mapped[str]
    size: Mapped[int] = mapped_column(BigInteger)
    length: Mapped[int] = mapped_column(BigInteger)
    chunk_size: Mapped[int]
    confirmed: Mapped[int] = mapped_column(BigInteger, default=0)
    message_id: Mapped[UUID | None] = mapped_column(index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(True))


class FileDelivery(Base):
    __tablename__ = "file_deliveries"
    resource_id: Mapped[UUID] = mapped_column(ForeignKey("file_resources.id", ondelete="CASCADE"), primary_key=True)
    target_id: Mapped[UUID] = mapped_column(ForeignKey("message_targets.id", ondelete="CASCADE"), primary_key=True, index=True)
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(True))
