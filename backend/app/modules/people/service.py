"""Money kept for other people."""

from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..accounts.models import Account, AccountType
from ..accounts.service import account_stats
from ..transactions.models import Transaction
from ..transactions.schemas import TransactionIn
from ..transactions.service import apply_body, txn_out
from .models import KeptMoney
from .schemas import KeptDetail, KeptOut

HELD = AccountType.held.value


def bad(msg: str) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, msg)


def account_name(db: Session, person: str, own_id: int | None = None) -> str:
    """ "Kept for Asha", numbered when that's taken."""
    base = f"Kept for {person}"
    name, n = base, 2
    while db.scalar(
        select(Account.id).where(
            Account.type == HELD, func.lower(Account.name) == name.lower(), Account.id != (own_id or 0)
        )
    ):
        name, n = f"{base} ({n})", n + 1
    return name


def _moves(account_id: int):
    return select(Transaction).where(or_(Transaction.source_id == account_id, Transaction.destination_id == account_id))


def kept_out(k: KeptMoney, stats: dict | None, first: date | None) -> KeptOut:
    a = k.account
    opening = -a.opening_balance
    st = stats or {"in": 0, "out": 0}
    received, given = opening + st["out"], st["in"]
    since = min([d for d in (a.opening_date if opening else None, first) if d], default=None)
    return KeptOut(
        id=a.id,
        name=a.name,
        person=k.person,
        keeping=received - given,
        received=received,
        given_back=given,
        opening=opening,
        since=since,
        return_by=k.return_by,
        overdue=bool(k.return_by and k.return_by < date.today() and received > given),
        notes=k.notes,
    )


def all_kept(db: Session) -> list[KeptOut]:
    rows = list(db.scalars(select(KeptMoney)))
    if not rows:
        return []
    ids = [k.account_id for k in rows]
    stats = account_stats(db, ids)
    first: dict[int, date] = {}
    for col in (Transaction.source_id, Transaction.destination_id):
        for aid, d in db.execute(select(col, func.min(Transaction.date)).where(col.in_(ids)).group_by(col)):
            first[aid] = min(d, first.get(aid, d))
    out = [kept_out(k, stats.get(k.account_id), first.get(k.account_id)) for k in rows]
    return sorted(out, key=lambda x: (x.keeping == 0, x.return_by or date.max, x.person.lower()))


def kept_total(db: Session) -> int:
    return sum(max(0, k.keeping) for k in all_kept(db))


def detail(db: Session, k: KeptMoney) -> KeptDetail:
    moves = list(db.scalars(_moves(k.account_id).order_by(Transaction.date.desc(), Transaction.id.desc())).unique())
    out = kept_out(k, account_stats(db, [k.account_id]).get(k.account_id), moves[-1].date if moves else None)
    return KeptDetail(**out.model_dump(), moves=[txn_out(t) for t in moves])


def settle(db: Session, k: KeptMoney) -> None:
    """Once it has all gone back, the account leaves the lists you pick accounts from."""
    db.flush()
    k.account.active = kept_out(k, account_stats(db, [k.account_id]).get(k.account_id), None).keeping != 0


def move(db: Session, k: KeptMoney, direction: str, amount: int, on: date, bank: Account, desc: str | None) -> None:
    src, dst = (k.account, bank) if direction == "in" else (bank, k.account)
    t = Transaction()
    body = TransactionIn(
        type="transfer",  # type: ignore[arg-type]
        date=on,
        amount=amount,
        description=desc or (f"To keep for {k.person}" if direction == "in" else f"Given back to {k.person}"),
        source_id=src.id,
        destination_id=dst.id,
        auto_match_bill=False,
    )
    apply_body(db, t, body, is_new=True)
    db.add(t)
