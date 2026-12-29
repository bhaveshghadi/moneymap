"""Money you keep for someone: details on top of an account of type `held`.

It sits in your own bank or cash, but it isn't yours. Getting it is a transfer held -> bank and
giving it back a transfer bank -> held (never income or spending), so the account's balance is
minus what you're keeping, and that is taken off your net worth.
"""

from datetime import date, datetime

from sqlalchemy import Date, DateTime, ForeignKey, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from ...db import Base
from ..accounts.models import Account


class KeptMoney(Base):
    __tablename__ = "kept_money"
    account_id: Mapped[int] = mapped_column(
        ForeignKey("account.id", ondelete="CASCADE", name="fk_kept_money_account_id_account"), primary_key=True
    )
    person: Mapped[str] = mapped_column(String(100))
    return_by: Mapped[date | None] = mapped_column(Date)
    notes: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime, server_default=func.now())

    account: Mapped[Account] = relationship(lazy="joined")
