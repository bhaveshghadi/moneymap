"""Transactions: foreign_currency / foreign_amount — what was paid in another currency (the rupee amount stays the money)

Revision ID: 0034_txn_foreign_amount
Revises: 0033_card_linked_cards
"""

import sqlalchemy as sa

from alembic import op

revision = "0034_txn_foreign_amount"
down_revision = "0033_card_linked_cards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("transaction") as b:
        b.add_column(sa.Column("foreign_currency", sa.String(length=3), nullable=True))
        b.add_column(sa.Column("foreign_amount", sa.Integer(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("transaction") as b:
        b.drop_column("foreign_amount")
        b.drop_column("foreign_currency")
