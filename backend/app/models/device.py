from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Device(Base):
    __tablename__ = "devices"
    __table_args__ = (UniqueConstraint("user_id", "installation_id"),)

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    installation_id: Mapped[UUID]
    generation: Mapped[int] = mapped_column(default=1)
    client_type: Mapped[str] = mapped_column(String(16))
    device_name: Mapped[str | None] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(True), server_default=func.now())
    last_active_at: Mapped[datetime] = mapped_column(DateTime(True), index=True)
    disabled_at: Mapped[datetime | None] = mapped_column(DateTime(True))
