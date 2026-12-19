"""Temporary encrypted resources and per-target acknowledgments."""
from alembic import op
import sqlalchemy as sa

revision = "6a6600000001"
down_revision = "6a5400000001"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "file_resources",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("owner_id", sa.UUID(), nullable=False),
        sa.Column("purpose", sa.String(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("size", sa.BigInteger(), nullable=False),
        sa.Column("length", sa.BigInteger(), nullable=False),
        sa.Column("chunk_size", sa.Integer(), nullable=False),
        sa.Column("confirmed", sa.BigInteger(), nullable=False),
        sa.Column("message_id", sa.UUID()),
        sa.Column("created_at", sa.DateTime(True), nullable=False),
        sa.Column("expires_at", sa.DateTime(True), nullable=False),
        sa.CheckConstraint("state IN ('uploading','ready','active','deleting','deleted')"),
        sa.CheckConstraint("purpose IN ('attachment','a2ui','persistent')"),
        sa.CheckConstraint("size > 0 AND chunk_size > 0 AND confirmed BETWEEN 0 AND length"),
    )
    op.create_index("ix_resource_due", "file_resources", ["state", "expires_at"])
    op.create_index("ix_resource_owner", "file_resources", ["owner_id", "state"])
    op.create_index("ix_file_resources_message_id", "file_resources", ["message_id"])
    op.create_table(
        "file_deliveries",
        sa.Column("resource_id", sa.UUID(), sa.ForeignKey("file_resources.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("target_id", sa.UUID(), sa.ForeignKey("message_targets.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("confirmed_at", sa.DateTime(True)),
    )
    op.create_index("ix_file_deliveries_target_id", "file_deliveries", ["target_id"])


def downgrade():
    op.drop_table("file_deliveries")
    op.drop_table("file_resources")
