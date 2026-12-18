"""Route encrypted operations without retaining content."""
from alembic import op
import sqlalchemy as sa

revision = "6a5400000001"
down_revision = "6a4600000001"
table = "message_acceptances"


def upgrade() -> None:
    op.add_column(table, sa.Column("operation", sa.String, nullable=False, server_default="message.create"))
    for name in ("target_message_id", "source_action_id", "origin_device"):
        op.add_column(table, sa.Column(name, sa.Uuid))
    op.add_column(table, sa.Column("origin_generation", sa.Integer))
    op.add_column(table, sa.Column("revision", sa.Integer, nullable=False, server_default="0"))
    op.add_column(table, sa.Column("closed", sa.Boolean, nullable=False, server_default="false"))
    op.create_index("ix_operation_target", table, ["target_message_id", "operation", "revision"],
                    postgresql_where=sa.text("target_message_id IS NOT NULL"))


def downgrade() -> None:
    op.drop_index("ix_operation_target", table_name=table)
    for name in ("closed", "revision", "origin_generation", "origin_device",
                 "source_action_id", "target_message_id", "operation"):
        op.drop_column(table, name)
