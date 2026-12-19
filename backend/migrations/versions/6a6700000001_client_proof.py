"""Bind sessions to Ed25519 keys and issue single-use challenges."""
from alembic import op
import sqlalchemy as sa

revision = "6a6700000001"
down_revision = "6a6600000001"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sessions", sa.Column("client_key", sa.LargeBinary(32)))
    op.create_table(
        "client_challenges",
        sa.Column("nonce", sa.LargeBinary(32), primary_key=True),
        sa.Column("session_id", sa.Uuid(), sa.ForeignKey("sessions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
    )
    for field in ("session_id", "expires_at"):
        op.create_index("ix_client_challenges_" + field, "client_challenges", [field])


def downgrade():
    op.drop_table("client_challenges")
    op.drop_column("sessions", "client_key")
