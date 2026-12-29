"""People: money kept for someone, and extra money that came back with money lent

Revision ID: 0037_people_money
"""

import sqlalchemy as sa
from alembic import op

revision = "0037_people_money"
down_revision = "0036_net_worth_day"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "kept_money",
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("account.id", ondelete="CASCADE", name="fk_kept_money_account_id_account"),
            primary_key=True,
        ),
        sa.Column("person", sa.String(length=100), nullable=False),
        sa.Column("return_by", sa.Date(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_table(
        "lent_extra",
        sa.Column(
            "transaction_id",
            sa.Integer(),
            sa.ForeignKey("transaction.id", ondelete="CASCADE", name="fk_lent_extra_transaction_id_transaction"),
            primary_key=True,
        ),
        sa.Column(
            "account_id",
            sa.Integer(),
            sa.ForeignKey("account.id", ondelete="CASCADE", name="fk_lent_extra_account_id_account"),
            nullable=False,
        ),
    )
    op.create_index("ix_lent_extra_account_id", "lent_extra", ["account_id"])
    op.add_column("net_worth_day", sa.Column("kept", sa.Integer(), server_default="0", nullable=False))


def downgrade() -> None:
    with op.batch_alter_table("net_worth_day") as batch:
        batch.drop_column("kept")
    op.drop_index("ix_lent_extra_account_id", table_name="lent_extra")
    op.drop_table("lent_extra")
    op.drop_table("kept_money")
