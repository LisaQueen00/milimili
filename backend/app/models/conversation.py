import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class Conversation(Base):
    __tablename__ = "conversations"

    __table_args__ = (
        CheckConstraint(
            "type IN ('direct', 'group')",
            name="ck_conversations_type",
        ),
        CheckConstraint(
            "status IN ('active', 'dissolved')",
            name="ck_conversations_status",
        ),
        CheckConstraint(
            """
            (
                type = 'direct'
                AND direct_user_1_id IS NOT NULL
                AND direct_user_2_id IS NOT NULL
                AND direct_user_1_id < direct_user_2_id
                AND created_by IN (
                    direct_user_1_id,
                    direct_user_2_id
                )
                AND name IS NULL
                AND status = 'active'
            )
            OR
            (
                type = 'group'
                AND direct_user_1_id IS NULL
                AND direct_user_2_id IS NULL
                AND name IS NOT NULL
                AND length(trim(name)) > 0
            )
            """,
            name="ck_conversations_type_fields",
        ),
        CheckConstraint(
            """
            (
                status = 'active'
                AND dissolved_at IS NULL
            )
            OR
            (
                status = 'dissolved'
                AND dissolved_at IS NOT NULL
            )
            """,
            name="ck_conversations_dissolved_at",
        ),
        UniqueConstraint(
            "direct_user_1_id",
            "direct_user_2_id",
            name="uq_conversations_direct_pair",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )

    last_sequence: Mapped[int] = mapped_column(server_default="0")

    type: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
    )

    name: Mapped[str | None] = mapped_column(
        String(128),
        nullable=True,
    )

    created_by: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(16),
        nullable=False,
        default="active",
        server_default="active",
    )

    direct_user_1_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )

    direct_user_2_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="RESTRICT"),
        nullable=True,
    )

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
    )

    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    dissolved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )