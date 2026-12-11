"""Changing many transactions at once (the ones selected on the Transactions page), and finding the
others from the same payee after you re-categorise one.

Each row goes through the same checks as a single edit (`apply_body`); a row that can't take the
change (an income category on a payment, a loan EMI …) is skipped and reported, never half-done."""

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..accounts.models import OWN_TYPES, Account
from ..categories.models import Category
from .models import Transaction, TransactionType
from .schemas import BulkEditIn, BulkEditOut, BulkSkip, SimilarOut, TransactionIn
from .service import FALLBACK, apply_body

STAND_IN = {name.lower() for name in FALLBACK.values()}


def body_of(t: Transaction) -> TransactionIn:
    """A transaction as it is now, in the shape an edit takes."""
    return TransactionIn(
        type=TransactionType(t.type),
        date=t.date,
        amount=t.amount,
        description=t.description,
        source_id=t.source_id,
        destination_id=t.destination_id,
        category_id=t.category_id,
        budget_id=t.budget_id,
        bill_id=t.bill_id,
        auto_match_bill=False,
        gmail_message_id=t.gmail_message_id,
        tags=[tag.name for tag in t.tags],
        notes=t.notes,
        counts_for=t.counts_for,
    )


def _change(db: Session, t: Transaction, body: BulkEditIn, sent: set[str]) -> str | None:
    """Apply the bulk change to one transaction. Returns why it was skipped, or None."""
    if t.loan_id or t.emi_id:
        return "part of a loan or EMI — change it on the Loans / Credit cards page"
    b = body_of(t)
    if body.transfer_account_id is not None:
        if t.type == TransactionType.transfer.value:
            return "already a transfer"
        if t.type == TransactionType.withdrawal.value:
            if body.transfer_account_id == t.source_id:
                return "it's from that account"
            b = b.model_copy(update={"type": TransactionType.transfer, "destination_id": body.transfer_account_id})
        else:
            if body.transfer_account_id == t.destination_id:
                return "it's into that account"
            b = b.model_copy(update={"type": TransactionType.transfer, "source_id": body.transfer_account_id})
        b = b.model_copy(update={"category_id": None, "budget_id": None, "bill_id": None})
    if "category_id" in sent:
        if t.type == TransactionType.transfer.value:
            return "a transfer has no category"
        b = b.model_copy(update={"category_id": body.category_id})
    if "budget_id" in sent:
        if t.type != TransactionType.withdrawal.value:
            return "only spending goes in a budget"
        b = b.model_copy(update={"budget_id": body.budget_id})
    if body.add_tags or body.remove_tags:
        drop = {x.strip().lower() for x in body.remove_tags}
        tags = [x for x in b.tags if x.lower() not in drop]
        for x in body.add_tags:
            if x.strip() and x.strip().lower() not in {y.lower() for y in tags}:
                tags.append(x.strip())
        b = b.model_copy(update={"tags": tags})
    try:
        apply_body(db, t, b, is_new=False)
    except HTTPException as e:
        return str(e.detail)
    return None


def bulk_edit(db: Session, body: BulkEditIn) -> BulkEditOut:
    sent = body.model_fields_set
    if body.transfer_account_id is not None:
        acct = db.get(Account, body.transfer_account_id)
        if acct is None or acct.type not in {str(x) for x in OWN_TYPES}:
            raise HTTPException(422, "Choose one of your own accounts for the transfer.")
    if "category_id" in sent and body.category_id is not None and db.get(Category, body.category_id) is None:
        raise HTTPException(422, "Category not found")
    rows = list(db.scalars(select(Transaction).where(Transaction.id.in_(set(body.ids)))).unique())
    changed, skipped = 0, []
    for t in rows:
        nested = db.begin_nested()  # a row that can't take the change is left exactly as it was
        why = _change(db, t, body, sent)
        if why:
            nested.rollback()
            db.refresh(t)
            skipped.append(BulkSkip(id=t.id, description=t.description, reason=why))
        else:
            nested.commit()
            changed += 1
    db.commit()
    return BulkEditOut(changed=changed, skipped=skipped)


def similar(db: Session, t: Transaction) -> SimilarOut:
    """The other payments to (or money from) the same payee whose category differs from this one's."""
    if t.type == TransactionType.transfer.value or t.category_id is None:
        return SimilarOut(payee=None, ids=[])
    side = Transaction.destination_id if t.type == TransactionType.withdrawal.value else Transaction.source_id
    payee = t.destination if t.type == TransactionType.withdrawal.value else t.source
    names = {n.lower() for n in db.scalars(select(Category.name))}
    if payee is None or payee.name.lower() in STAND_IN | names:
        return SimilarOut(payee=None, ids=[])  # a stand-in named after a category isn't a real payee
    q = select(Transaction.id).where(
        side == payee.id,
        Transaction.type == t.type,
        Transaction.id != t.id,
        Transaction.loan_id.is_(None),
        Transaction.emi_id.is_(None),
        or_(Transaction.category_id.is_(None), Transaction.category_id != t.category_id),
    )
    ids = list(db.scalars(q.order_by(Transaction.date.desc())))
    return SimilarOut(payee=payee.name, ids=ids)
