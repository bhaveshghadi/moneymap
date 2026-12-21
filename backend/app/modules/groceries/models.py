"""Grocery tracking: your item list, what the house needs each month, and the items on each purchase.

Quantities are whole thousandths of the item's unit (1.5 kg = 1500, 12 pieces = 12000), so sums stay exact.
Money is paise. A purchase's items hang off an ordinary expense (transaction): the payment stays the money,
the lines only say what it bought.
"""

from datetime import date, datetime

from sqlalchemy import Boolean, Date, DateTime, ForeignKey, Integer, String, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column

from ...db import Base

UNITS = ("kg", "l", "pack", "piece")  # an item's unit; g / ml / dozen are entered and converted


class GroceryGroup(Base):
    __tablename__ = "grocery_group"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(60), unique=True)
    position: Mapped[int] = mapped_column(Integer, default=0)


class GroceryItem(Base):
    __tablename__ = "grocery_item"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(80), unique=True)
    group_id: Mapped[int | None] = mapped_column(
        ForeignKey("grocery_group.id", ondelete="SET NULL", name="fk_grocery_item_group_id_grocery_group"), index=True
    )
    unit: Mapped[str] = mapped_column(String(8), default="kg")
    # the standing monthly list: how much the house needs each month (None = not on the list)
    monthly_qty: Mapped[int | None] = mapped_column(Integer)
    expected_price: Mapped[int | None] = mapped_column(Integer)  # paise per 1 unit, from the app / shop you checked
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())


class GroceryMonthLine(Base):
    """One month's change to the standing list: another quantity (0 = not needed this month), a one-off item,
    or a tick ("got it") for something bought without entering it."""

    __tablename__ = "grocery_month_line"
    __table_args__ = (UniqueConstraint("month", "item_id", name="uq_grocery_month_line_month_item_id"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    month: Mapped[date] = mapped_column(Date, index=True)  # first day of the month
    item_id: Mapped[int] = mapped_column(
        ForeignKey("grocery_item.id", ondelete="CASCADE", name="fk_grocery_month_line_item_id_grocery_item")
    )
    qty: Mapped[int | None] = mapped_column(Integer)  # None = the standing quantity
    done: Mapped[bool] = mapped_column(Boolean, default=False)


class GroceryLine(Base):
    """An item on a purchase (an expense transaction)."""

    __tablename__ = "grocery_line"
    id: Mapped[int] = mapped_column(primary_key=True)
    transaction_id: Mapped[int] = mapped_column(
        ForeignKey("transaction.id", ondelete="CASCADE", name="fk_grocery_line_transaction_id_transaction"),
        index=True,
    )
    item_id: Mapped[int] = mapped_column(
        ForeignKey("grocery_item.id", ondelete="RESTRICT", name="fk_grocery_line_item_id_grocery_item"), index=True
    )
    qty: Mapped[int] = mapped_column(Integer)  # thousandths of the item's unit
    amount: Mapped[int] = mapped_column(Integer)  # paise paid for this line
    position: Mapped[int] = mapped_column(Integer, default=0)
