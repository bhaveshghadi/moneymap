"""Inbox: twin_id — the same payment already in the Inbox from the other source (SMS vs email)

Revision ID: 0032_inbox_twin
Revises: 0031_inbox_source
"""

import sqlalchemy as sa

from alembic import op

revision = "0032_inbox_twin"
down_revision = "0031_inbox_source"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("gmail_message") as b:
        b.add_column(sa.Column("twin_id", sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("gmail_message") as b:
        b.drop_column("twin_id")
