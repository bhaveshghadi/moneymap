"""Inbox: where an item came from (email | sms)

Revision ID: 0031_inbox_source
Revises: 0030_txn_counts_for
Create Date: 2026-12-11 10:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0031_inbox_source"
down_revision: Union[str, None] = "0030_txn_counts_for"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("gmail_message", schema=None) as batch_op:
        batch_op.add_column(sa.Column("source", sa.String(length=8), server_default="email", nullable=False))
        batch_op.create_index(batch_op.f("ix_gmail_message_source"), ["source"], unique=False)


def downgrade() -> None:
    with op.batch_alter_table("gmail_message", schema=None) as batch_op:
        batch_op.drop_index(batch_op.f("ix_gmail_message_source"))
        batch_op.drop_column("source")
