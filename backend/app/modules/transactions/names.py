"""Is this the same payee? Used where the same amount on nearly the same day could be one payment
(Inbox "already recorded", SMS / email twins, statement duplicates): the same amount can go to
different people, so when both sides name someone, the names must share a word."""

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..categories.models import Category
from ..categories.suggest import words
from .models import Transaction, TransactionType


def names_differ(a: str | None, b: str | None) -> bool:
    """True only when both texts name someone and share no word. A cut-off word still counts as the
    same ("Oberoi M" / "Oberoi Mall", "Technologies Pri" / "Technologies Private")."""
    wa, wb = words(a or ""), words(b or "")
    if not wa or not wb:
        return False  # one side doesn't say who: can't tell
    return not any(x.startswith(y) or y.startswith(x) for x in wa for y in wb)


def stand_ins(db: Session) -> set[str]:
    """Payee names that only stand in for one (a category's name, "Spending", "Income")."""
    return {n.lower() for n in db.scalars(select(Category.name))} | {"spending", "income"}


def payee_text(t: Transaction, fillers: set[str]) -> str:
    """Who a transaction was paid to / received from, as the bank wrote it; "" when unknown
    (a transfer, or a hand entry whose payee only stands in for one: its description is your own words)."""
    if t.type == TransactionType.withdrawal:
        name = t.destination.name if t.destination else ""
    elif t.type == TransactionType.deposit:
        name = t.source.name if t.source else ""
    else:
        return ""
    if not name or name.strip().lower() in fillers:
        return ""
    return f"{name} {t.description or ''}"
