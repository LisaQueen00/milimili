"""Bind receipts to the sender membership active at acceptance."""
from alembic import op
import sqlalchemy as sa

revision = "6a4600000001"
down_revision = "6a4400000001"


def upgrade() -> None:
    # Existing rows lack a trustworthy sender membership. Never guess on rejoin.
    op.add_column("message_acceptances", sa.Column("sender_membership_id", sa.Uuid))


def downgrade() -> None:
    op.drop_column("message_acceptances", "sender_membership_id")
