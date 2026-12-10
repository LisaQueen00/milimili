from sqlalchemy import String
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class RolePermission(Base):
    __tablename__ = "role_permissions"

    role: Mapped[str] = mapped_column(
        String(32),
        primary_key=True,
    )

    permissions: Mapped[list[str]] = mapped_column(
        JSONB,
        nullable=False,
        default=list,
    )