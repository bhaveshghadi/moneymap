from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ...db import get_db
from ..auth.security import current_user
from ..transactions.models import Transaction, TransactionType
from ..transactions.schemas import TransactionIn
from ..transactions.service import apply_body
from . import service as svc
from .models import GroceryGroup, GroceryItem, GroceryLine
from .schemas import (
    GroupIn,
    GroupOut,
    ItemIn,
    ItemOut,
    ItemPrices,
    LinesIn,
    MonthLineIn,
    MonthOut,
    PurchaseIn,
    PurchaseOut,
    ReportOut,
)

router = APIRouter(prefix="/groceries", tags=["groceries"], dependencies=[Depends(current_user)])

MONTH = Query(default=None, pattern=r"^\d{4}-\d{2}$")


def _unique_group(db: Session, name: str, gid: int | None = None) -> None:
    same = db.scalar(select(GroceryGroup).where(func.lower(GroceryGroup.name) == name.lower()))
    if same is not None and same.id != gid:
        raise HTTPException(status.HTTP_409_CONFLICT, "A group with that name already exists")


def _commit(db: Session, what: str) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, f"{what} with that name already exists") from None


# ---------------------------------------------------------------- groups


@router.get("/groups", response_model=list[GroupOut])
def list_groups(db: Session = Depends(get_db)) -> list[GroupOut]:
    out = svc.groups_out(db)
    db.commit()  # the starter groups, the first time
    return out


@router.post("/groups", response_model=GroupOut, status_code=201)
def create_group(body: GroupIn, db: Session = Depends(get_db)) -> GroupOut:
    _unique_group(db, body.name)
    last = db.scalar(select(func.max(GroceryGroup.position))) or 0
    g = GroceryGroup(name=body.name, position=last + 1)
    db.add(g)
    _commit(db, "A group")
    return GroupOut(id=g.id, name=g.name, position=g.position)


@router.put("/groups/{gid}", response_model=GroupOut)
def rename_group(gid: int, body: GroupIn, db: Session = Depends(get_db)) -> GroupOut:
    g = db.get(GroceryGroup, gid)
    if g is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Group not found")
    _unique_group(db, body.name, gid)
    g.name = body.name
    _commit(db, "A group")
    return GroupOut(id=g.id, name=g.name, position=g.position)


@router.delete("/groups/{gid}", status_code=204)
def delete_group(gid: int, db: Session = Depends(get_db)) -> None:
    """Its items stay, without a group."""
    g = db.get(GroceryGroup, gid)
    if g is not None:
        db.delete(g)
        db.commit()


# ---------------------------------------------------------------- items


@router.get("/items", response_model=list[ItemOut])
def list_items(db: Session = Depends(get_db)) -> list[ItemOut]:
    """Your items, each with the last price you paid."""
    out = svc.all_items(db)
    db.commit()
    return out


def _item_fields(db: Session, it: GroceryItem, body: ItemIn) -> None:
    svc.check_group(db, body.group_id)
    same = svc.find_item(db, body.name)
    if same is not None and same.id != it.id:
        raise HTTPException(status.HTTP_409_CONFLICT, "An item with that name already exists")
    if it.id is not None and body.unit != it.unit:
        used = db.scalar(select(func.count(GroceryLine.id)).where(GroceryLine.item_id == it.id))
        if used:
            raise HTTPException(422, "This item has purchases in its unit; add a new item for another unit")
    it.name = body.name
    it.group_id = body.group_id
    it.unit = body.unit
    it.monthly_qty = round(body.monthly_qty * 1000) if body.monthly_qty else None
    it.expected_price = body.expected_price
    it.active = body.active


@router.post("/items", response_model=ItemOut, status_code=201)
def create_item(body: ItemIn, db: Session = Depends(get_db)) -> ItemOut:
    it = GroceryItem()
    _item_fields(db, it, body)
    db.add(it)
    _commit(db, "An item")
    return svc.item_out(db, it)


@router.put("/items/{iid}", response_model=ItemOut)
def update_item(iid: int, body: ItemIn, db: Session = Depends(get_db)) -> ItemOut:
    it = db.get(GroceryItem, iid)
    if it is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Item not found")
    _item_fields(db, it, body)
    _commit(db, "An item")
    return svc.item_out(db, it)


@router.delete("/items/{iid}", status_code=204)
def delete_item(iid: int, db: Session = Depends(get_db)) -> None:
    it = db.get(GroceryItem, iid)
    if it is None:
        return
    if db.scalar(select(func.count(GroceryLine.id)).where(GroceryLine.item_id == iid)):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This item is on past purchases. Untick Active to hide it instead."
        )
    db.delete(it)
    db.commit()


# ---------------------------------------------------------------- month


@router.get("/month", response_model=MonthOut)
def get_month(month: str | None = MONTH, db: Session = Depends(get_db)) -> MonthOut:
    """The month's list (standing list + this month's changes) against what you bought, and the spend."""
    out = svc.month_view(db, month)
    db.commit()  # filled-in budget amounts
    return out


@router.put("/month/{month}/items/{iid}", status_code=204)
def set_month_item(month: str, iid: int, body: MonthLineIn, db: Session = Depends(get_db)) -> None:
    """This month only: another quantity (0 = not needed), a one-off item, or a tick."""
    svc.set_month_line(db, month, iid, body.qty, body.done)
    db.commit()


@router.delete("/month/{month}/items/{iid}", status_code=204)
def reset_month_item(month: str, iid: int, db: Session = Depends(get_db)) -> None:
    """Back to the standing list (a one-off item leaves the month)."""
    svc.clear_month_line(db, month, iid)
    db.commit()


# ---------------------------------------------------------------- purchases


@router.post("/purchases", response_model=PurchaseOut, status_code=201)
def create_purchase(body: PurchaseIn, db: Session = Depends(get_db)) -> PurchaseOut:
    """Record a purchase and its items in one go (the payment is an ordinary expense)."""
    from ..rules.engine import run_on_new

    amount = body.amount or sum(ln.amount for ln in body.lines)
    if amount <= 0:
        raise HTTPException(422, "Enter the amount paid")
    shop = (body.shop or "").strip() or None
    tin = TransactionIn(
        type=TransactionType.withdrawal,
        date=body.date,
        amount=amount,
        description=shop or "Groceries",
        source_id=body.account_id,
        destination_name=shop,
        category_id=body.category_id if body.category_id is not None else svc.default_category(db),
        notes=body.notes,
    )
    t = Transaction()
    apply_body(db, t, tin, is_new=True)
    db.add(t)
    db.flush()
    db.refresh(t)
    run_on_new(db, t)
    svc.set_lines(db, t, body.lines)
    db.commit()
    db.refresh(t)
    return svc.purchase_out(db, t)


@router.get("/purchases/{tid}", response_model=PurchaseOut)
def get_purchase(tid: int, db: Session = Depends(get_db)) -> PurchaseOut:
    return svc.purchase_out(db, svc._txn(db, tid))


@router.put("/purchases/{tid}", response_model=PurchaseOut)
def set_purchase_items(tid: int, body: LinesIn, db: Session = Depends(get_db)) -> PurchaseOut:
    """Replace the items on an expense you recorded. The payment's amount doesn't change."""
    t = svc._txn(db, tid)
    svc.set_lines(db, t, body.lines)
    db.commit()
    db.refresh(t)
    return svc.purchase_out(db, t)


# ---------------------------------------------------------------- reports


@router.get("/report", response_model=ReportOut)
def get_report(month: str | None = MONTH, db: Session = Depends(get_db)) -> ReportOut:
    """Grocery spend over 6 months, and by group and item for the month against the one before."""
    out = svc.report(db, month)
    db.commit()
    return out


@router.get("/prices", response_model=list[ItemPrices])
def get_prices(db: Session = Depends(get_db)) -> list[ItemPrices]:
    """Price per unit over the last 12 months; biggest changes first."""
    return svc.prices(db)
