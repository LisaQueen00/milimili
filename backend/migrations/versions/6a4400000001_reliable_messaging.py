"""Persist message identity, temporary outbox, recipient plans and receipts."""
from alembic import op
import sqlalchemy as sa

revision = "6a4400000001"
down_revision = "6a4200000001"


def upgrade() -> None:
    op.add_column("conversations", sa.Column(
        "last_sequence", sa.Integer, nullable=False, server_default="0"))
    op.add_column("conversation_members", sa.Column(
        "membership_id", sa.Uuid, nullable=False, server_default=sa.text("gen_random_uuid()")))
    op.create_table("deployment_key_state",
                    sa.Column("id", sa.Integer, primary_key=True, autoincrement=False),
                    sa.Column("key_id", sa.String, nullable=False))
    op.create_table(
        "message_acceptances",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("sender_id", sa.Uuid, nullable=False),
        sa.Column("conversation_id", sa.Uuid, nullable=False),
        sa.Column("client_message_id", sa.Uuid, nullable=False),
        sa.Column("fingerprint", sa.LargeBinary, nullable=False),
        sa.Column("sequence", sa.Integer, nullable=False),
        sa.Column("created_at", sa.DateTime(True), nullable=False),
        sa.Column("expires_at", sa.DateTime(True), nullable=False, index=True),
        sa.Column("outbox", sa.LargeBinary),
        sa.Column("accepted", sa.Boolean, nullable=False),
        sa.UniqueConstraint("sender_id", "conversation_id", "client_message_id"),
        sa.UniqueConstraint("conversation_id", "sequence"),
    )
    op.create_index("ix_pending_outbox", "message_acceptances", ["created_at"],
                    postgresql_where=sa.text("outbox IS NOT NULL"))
    op.create_table(
        "message_targets",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("message_id", sa.Uuid, sa.ForeignKey(
            "message_acceptances.id", ondelete="CASCADE"), nullable=False),
        sa.Column("user_id", sa.Uuid, nullable=False),
        sa.Column("membership_id", sa.Uuid, nullable=False),
        sa.Column("device_id", sa.Uuid),
        sa.Column("generation", sa.Integer),
        sa.Column("state", sa.String, nullable=False),
        sa.Column("stream_seq", sa.BigInteger),
        sa.Column("scan_from", sa.BigInteger),
        sa.Column("retry_at", sa.DateTime(True), nullable=False, server_default=sa.func.now()),
        sa.Column("delivered_at", sa.DateTime(True)),
        sa.UniqueConstraint("message_id", "user_id", "device_id", "generation",
                            postgresql_nulls_not_distinct=True),
    )
    op.create_index("ix_target_due", "message_targets", ["state", "retry_at"])
    op.create_index("ix_target_device", "message_targets", ["device_id", "generation", "state"])


def downgrade() -> None:
    if op.get_bind().scalar(sa.text(
        "SELECT EXISTS (SELECT FROM message_acceptances) OR EXISTS (SELECT FROM deployment_key_state)"
    )):
        raise RuntimeError("Preserve pending messages and deployment key identity")
    for table in ("message_targets", "message_acceptances", "deployment_key_state"):
        op.drop_table(table)
    op.drop_column("conversation_members", "membership_id")
    op.drop_column("conversations", "last_sequence")
