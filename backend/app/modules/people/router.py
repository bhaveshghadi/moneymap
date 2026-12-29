"""People: money you lent (kept by the investments module) and money you're keeping for someone."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ...db import get_db
from ..accounts.models import Account
from ..auth.security import current_user
from ..categories.suggest import words
from ..investments.service import all_investments, bank_account, linkable_payments
from ..transactions.models import Transaction
from .models import KeptMoney
from .schemas import KeptDetail, KeptIn, KeptLinkable, KeptLinkIn, KeptMoveIn, KeptPatch, PeopleOut
from .service import HELD, account_name, all_kept, bad, detail, move, settle

router = APIRouter(prefix="/people", tags=["people"], dependencies=[Depends(current_user)])


def _get(db: Session, account_id: int) -> KeptMoney:
    k = db.get(KeptMoney, account_id)
    if k is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Not found")
    return k


@router.get("", response_model=PeopleOut)
def people(db: Session = Depends(get_db)) -> PeopleOut:
    lent = [i for i in all_investments(db) if i.kind == "lent"]
    kept = all_kept(db)
    return PeopleOut(
        lent=lent,
        kept=kept,
        to_come_back=sum(max(0, i.still_out) for i in lent if i.status == "active"),
        keeping=sum(max(0, k.keeping) for k in kept),
    )


@router.post("/kept", response_model=KeptDetail, status_code=201)
def add_kept(body: KeptIn, db: Session = Depends(get_db)) -> KeptDetail:
    bank = bank_account(db, body.bank_id, "the money came into") if body.bank_id else None
    acct = Account(
        name=account_name(db, body.person),
        type=HELD,
        opening_balance=0 if bank else -body.amount,
        opening_date=None if bank else body.date,
        active=True,
    )
    db.add(acct)
    db.flush()
    k = KeptMoney(
        account_id=acct.id, person=body.person, return_by=body.return_by, notes=(body.notes or "").strip() or None
    )
    k.account = acct
    db.add(k)
    db.flush()
    if bank:
        move(db, k, "in", body.amount, body.date, bank, None)
    db.commit()
    return detail(db, k)


@router.get("/kept/{account_id}", response_model=KeptDetail)
def get_kept(account_id: int, db: Session = Depends(get_db)) -> KeptDetail:
    return detail(db, _get(db, account_id))


@router.patch("/kept/{account_id}", response_model=KeptDetail)
def update_kept(account_id: int, body: KeptPatch, db: Session = Depends(get_db)) -> KeptDetail:
    k = _get(db, account_id)
    data = body.model_dump(exclude_unset=True)
    if data.get("person") and data["person"] != k.person:
        k.person = data["person"]
        k.account.name = account_name(db, k.person, k.account_id)
    if "return_by" in data:
        k.return_by = data["return_by"]
    if "notes" in data:
        k.notes = (data["notes"] or "").strip() or None
    if data.get("opening") is not None:
        k.account.opening_balance = -data["opening"]
        k.account.opening_date = k.account.opening_date or k.created_at.date()
    settle(db, k)
    db.commit()
    return detail(db, k)


@router.post("/kept/{account_id}/move", response_model=KeptDetail)
def add_move(account_id: int, body: KeptMoveIn, db: Session = Depends(get_db)) -> KeptDetail:
    """They gave you more to keep, or you gave some (or all) of it back."""
    k = _get(db, account_id)
    back = body.direction == "out"
    bank = bank_account(db, body.bank_id, "it was paid from" if back else "the money came into", card=back)
    keeping = detail(db, k).keeping
    if back and body.amount > keeping:
        raise bad(
            f"You're keeping ₹{max(0, keeping) / 100:,.2f} for {k.person}. "
            "Record anything you gave beyond that as an expense, or as money lent."
        )
    move(db, k, body.direction, body.amount, body.date, bank, (body.description or "").strip() or None)
    settle(db, k)
    db.commit()
    return detail(db, k)


@router.get("/kept/{account_id}/linkable", response_model=list[KeptLinkable])
def linkable(account_id: int, q: str = "", db: Session = Depends(get_db)) -> list[KeptLinkable]:
    """Income and expenses already recorded that may be this money: the ones naming the person first,
    then the latest. `q`: words in the description, or an amount."""
    k = _get(db, account_id)
    who = set(words(k.person))
    text = q.strip().lower()
    number = text.replace(",", "").replace("₹", "").strip()
    out = []
    for t in db.scalars(linkable_payments()).unique():
        came_in = t.type == "deposit"
        bank, other = (t.destination, t.source) if came_in else (t.source, t.destination)
        said = f"{t.description} {other.name} {t.notes or ''}"
        rupees = f"{t.amount / 100:.2f}"
        if text and text not in said.lower() and number not in (rupees, rupees.removesuffix(".00")):
            continue
        out.append(
            KeptLinkable(
                transaction_id=t.id,
                date=t.date,
                amount=t.amount,
                direction="in" if came_in else "out",
                description=t.description,
                account=bank.name,
                category=t.category.name if t.category else None,
                named=bool(who & set(words(said))),
            )
        )
    return sorted(out, key=lambda r: not r.named)[:40]


@router.post("/kept/{account_id}/link", response_model=KeptDetail)
def link(account_id: int, body: KeptLinkIn, db: Session = Depends(get_db)) -> KeptDetail:
    """Turn payments recorded as income / spending into money kept / given back."""
    k = _get(db, account_id)
    allowed = set(db.scalars(linkable_payments().with_only_columns(Transaction.id).limit(None)))
    came_in = 0
    for tid in set(body.ids):
        t = db.get(Transaction, tid)
        if t is None or tid not in allowed:
            raise bad("A chosen payment can't be moved here (it changed or belongs to a loan or card EMI).")
        if t.type == "deposit":
            t.source_id = k.account_id
            came_in += t.amount
        else:
            t.destination_id = k.account_id
        t.type = "transfer"
        t.category_id = t.budget_id = t.bill_id = None
    if body.lower_opening:
        k.account.opening_balance = min(0, k.account.opening_balance + came_in)
    settle(db, k)
    db.commit()
    db.expire_all()
    return detail(db, k)


@router.delete("/kept/{account_id}", status_code=204)
def delete_kept(account_id: int, db: Session = Depends(get_db)) -> None:
    """Remove it with its money in / out entries (your bank balance changes back)."""
    k = _get(db, account_id)
    for t in db.scalars(
        select(Transaction).where(or_(Transaction.source_id == account_id, Transaction.destination_id == account_id))
    ).unique():
        db.delete(t)
    a = k.account
    db.delete(k)
    db.flush()
    db.delete(a)
    db.commit()
