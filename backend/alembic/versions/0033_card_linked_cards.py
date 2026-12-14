"""Credit cards: linked_cards — other cards billed on the same card (add-on / linked cards):
[{last4, name, network}]

Revision ID: 0033_card_linked_cards
Revises: 0032_inbox_twin
"""

import sqlalchemy as sa

from alembic import op

revision = "0033_card_linked_cards"
down_revision = "0032_inbox_twin"
branch_labels = None
depends_on = None


def upgrade() -> None:
    with op.batch_alter_table("credit_card") as b:
        b.add_column(sa.Column("linked_cards", sa.JSON(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("credit_card") as b:
        b.drop_column("linked_cards")
