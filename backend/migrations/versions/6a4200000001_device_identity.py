"""Bind sessions to installation generations without guessing legacy identities."""
import sqlalchemy as sa
from alembic import op

revision = "6a4200000001"
down_revision = "de1404e5a3c4"


def upgrade() -> None:
    op.create_table(
        "devices",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
        sa.Column("installation_id", sa.Uuid(), nullable=False),
        sa.Column("generation", sa.Integer(), nullable=False),
        sa.Column("client_type", sa.String(16), nullable=False),
        sa.Column("device_name", sa.String(128)),
        sa.Column("created_at", sa.DateTime(True), nullable=False, server_default=sa.func.now()),
        sa.Column("last_active_at", sa.DateTime(True), nullable=False),
        sa.Column("disabled_at", sa.DateTime(True)),
        sa.UniqueConstraint("user_id", "installation_id"),
    )
    op.create_index("ix_devices_last_active_at", "devices", ["last_active_at"])
    op.add_column("sessions", sa.Column("device_id", sa.Uuid(), sa.ForeignKey("devices.id")))
    op.create_index("ix_sessions_device_id", "sessions", ["device_id"])
    op.add_column("sessions", sa.Column("device_generation", sa.Integer()))
    op.add_column("sessions", sa.Column("management", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.execute("UPDATE sessions SET revoked_at = now() WHERE revoked_at IS NULL")


def downgrade() -> None:
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM devices) OR EXISTS (SELECT FROM sessions WHERE management)")):
        raise RuntimeError("Preserve device identities and restricted sessions before rollback")
    for column in ("management", "device_generation", "device_id"):
        op.drop_column("sessions", column)
    op.drop_table("devices")
