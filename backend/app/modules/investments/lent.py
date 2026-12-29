"""Money lent: people sometimes give back more than you lent. What you lent coming back is a transfer;
anything beyond it is money you received (income), kept as its own entry."""

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..accounts.models import AccountType
from ..accounts.service import find_or_create_counterparty
from ..categories.models import Category
from ..transactions.models import Transaction, TransactionType
from ..transactions.schemas import TransactionIn
from ..transactions.service import apply_body
from .models import Investment, LentExtra

TRANSFER, DEPOSIT = TransactionType.transfer.value, TransactionType.deposit.value
DEFAULT_CATEGORIES = ("gift", "other income")


def still_out(inv: Investment, txns: list[Transaction]) -> int:
    """What you lent that hasn't come back; below zero = more came back than you lent."""
    a = inv.account
    moves = [t for t in txns if t.type != DEPOSIT]
    return (
        a.opening_balance
        + sum(t.amount for t in moves if t.destination_id == a.id)
        - sum(t.amount for t in moves if t.source_id == a.id)
    )


def extra_received(txns: list[Transaction]) -> int:
    """`txns` holds the extra entries too (income, next to the transfers)."""
    return sum(t.amount for t in txns if t.type == DEPOSIT)


def _category(db: Session, category_id: int | None) -> int | None:
    if category_id is not None:
        c = db.get(Category, category_id)
        if c is None or c.kind != "income":
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "Choose an income category for the extra money.")
        return c.id
    for name in DEFAULT_CATEGORIES:
        found = db.scalar(select(Category.id).where(func.lower(Category.name) == name, Category.kind == "income"))
        if found:
            return found
    return None


def split_extra(db: Session, inv: Investment, category_id: int | None = None) -> int:
    """Take what came back beyond the money lent out of the latest repayments and record it as income.
    Returns the extra; 0 = nothing to split."""
    db.flush()
    a = inv.account
    moves = list(
        db.scalars(
            select(Transaction)
            .where(Transaction.type == TRANSFER, or_(Transaction.source_id == a.id, Transaction.destination_id == a.id))
            .order_by(Transaction.date.desc(), Transaction.id.desc())
        ).unique()
    )
    over = extra = -still_out(inv, moves)
    if over <= 0:
        return 0
    category = _category(db, category_id)
    who = (inv.person or a.name).strip()[:120]
    for t in moves:
        if over <= 0:
            break
        if t.source_id != a.id:
            continue
        part = min(over, t.amount)
        over -= part
        if part == t.amount:  # all of it is extra
            t.type = DEPOSIT
            t.source_id = find_or_create_counterparty(db, who, AccountType.revenue).id
            t.category_id = category
            t.description = f"Extra from {who}"
            entry = t
        else:
            t.amount -= part
            entry = Transaction()
            body = TransactionIn(
                type="deposit",  # type: ignore[arg-type]
                date=t.date,
                amount=part,
                description=f"Extra from {who}",
                source_name=who,
                destination_id=t.destination_id,
                category_id=category,
                counts_for=t.counts_for,
                auto_match_bill=False,
            )
            apply_body(db, entry, body, is_new=True)
            db.add(entry)
        db.flush()
        db.add(LentExtra(transaction_id=entry.id, account_id=a.id))
    db.flush()
    return extra


def split_repayment(db: Session, amount: int, bank_id: int, start, end, claimed: set[int]) -> int | None:
    """The repayment (transfer) that with its extra makes up one bank credit of `amount`."""
    pairs = db.execute(
        select(Transaction, LentExtra.account_id)
        .join(LentExtra, LentExtra.transaction_id == Transaction.id)
        .where(Transaction.destination_id == bank_id, Transaction.date.between(start, end))
    ).unique()
    for extra, account_id in pairs:
        for tid in db.scalars(
            select(Transaction.id).where(
                Transaction.type == TRANSFER,
                Transaction.source_id == account_id,
                Transaction.destination_id == bank_id,
                Transaction.date == extra.date,
                Transaction.amount == amount - extra.amount,
            )
        ):
            if tid not in claimed:
                return tid
    return None
