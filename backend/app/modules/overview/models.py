from datetime import date

from sqlalchemy import Date
from sqlalchemy.orm import Mapped, mapped_column

from ...db import Base


class NetWorthDay(Base):
    """What you had and owed at the end of a day (paise). Investment values aren't kept anywhere else,
    so a past net worth can only come from here."""

    __tablename__ = "net_worth_day"
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    net_worth: Mapped[int]
    bank_cash: Mapped[int]
    investments: Mapped[int]
    cards_owed: Mapped[int]
    loans_owed: Mapped[int]
    kept: Mapped[int] = mapped_column(default=0, server_default="0")  # kept for other people
