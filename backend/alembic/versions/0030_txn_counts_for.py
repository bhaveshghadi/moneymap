"""Transactions: the month reports count it in, when not its own (counts_for)

Revision ID: 0030_txn_counts_for
Revises: 0029_bonds
Create Date: 2026-12-07 10:00:00

"""

from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "0030_txn_counts_for"
down_revision: Union[str, None] = "0029_bonds"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table("transaction", schema=None) as batch_op:
        batch_op.add_column(sa.Column("counts_for", sa.Date(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("transaction", schema=None) as batch_op:
        batch_op.drop_column("counts_for")
