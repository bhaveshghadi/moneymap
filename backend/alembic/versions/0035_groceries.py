"""Groceries: groups, items (with the standing monthly list), month changes, items on purchases

Revision ID: 0035_groceries
Revises: 0034_txn_foreign_amount
"""

import sqlalchemy as sa

from alembic import op

revision = "0035_groceries"
down_revision = "0034_txn_foreign_amount"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "grocery_group",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint("name"),
    )
    op.create_table(
        "grocery_item",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=80), nullable=False),
        sa.Column(
            "group_id",
            sa.Integer(),
            sa.ForeignKey("grocery_group.id", ondelete="SET NULL", name="fk_grocery_item_group_id_grocery_group"),
            nullable=True,
        ),
        sa.Column("unit", sa.String(length=8), nullable=False),
        sa.Column("monthly_qty", sa.Integer(), nullable=True),
        sa.Column("expected_price", sa.Integer(), nullable=True),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.UniqueConstraint("name"),
    )
    op.create_index("ix_grocery_item_group_id", "grocery_item", ["group_id"])
    op.create_table(
        "grocery_month_line",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("month", sa.Date(), nullable=False),
        sa.Column(
            "item_id",
            sa.Integer(),
            sa.ForeignKey("grocery_item.id", ondelete="CASCADE", name="fk_grocery_month_line_item_id_grocery_item"),
            nullable=False,
        ),
        sa.Column("qty", sa.Integer(), nullable=True),
        sa.Column("done", sa.Boolean(), nullable=False),
        sa.UniqueConstraint("month", "item_id", name="uq_grocery_month_line_month_item_id"),
    )
    op.create_index("ix_grocery_month_line_month", "grocery_month_line", ["month"])
    op.create_table(
        "grocery_line",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column(
            "transaction_id",
            sa.Integer(),
            sa.ForeignKey("transaction.id", ondelete="CASCADE", name="fk_grocery_line_transaction_id_transaction"),
            nullable=False,
        ),
        sa.Column(
            "item_id",
            sa.Integer(),
            sa.ForeignKey("grocery_item.id", ondelete="RESTRICT", name="fk_grocery_line_item_id_grocery_item"),
            nullable=False,
        ),
        sa.Column("qty", sa.Integer(), nullable=False),
        sa.Column("amount", sa.Integer(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_index("ix_grocery_line_transaction_id", "grocery_line", ["transaction_id"])
    op.create_index("ix_grocery_line_item_id", "grocery_line", ["item_id"])


def downgrade() -> None:
    op.drop_index("ix_grocery_line_item_id", table_name="grocery_line")
    op.drop_index("ix_grocery_line_transaction_id", table_name="grocery_line")
    op.drop_table("grocery_line")
    op.drop_index("ix_grocery_month_line_month", table_name="grocery_month_line")
    op.drop_table("grocery_month_line")
    op.drop_index("ix_grocery_item_group_id", table_name="grocery_item")
    op.drop_table("grocery_item")
    op.drop_table("grocery_group")
