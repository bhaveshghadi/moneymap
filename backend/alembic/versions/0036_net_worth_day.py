"""Net worth per day, for the change shown on the Overview

Revision ID: 0036_net_worth_day
"""

import sqlalchemy as sa
from alembic import op

revision = "0036_net_worth_day"
down_revision = "0035_groceries"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "net_worth_day",
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("net_worth", sa.Integer(), nullable=False),
        sa.Column("bank_cash", sa.Integer(), nullable=False),
        sa.Column("investments", sa.Integer(), nullable=False),
        sa.Column("cards_owed", sa.Integer(), nullable=False),
        sa.Column("loans_owed", sa.Integer(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("net_worth_day")
