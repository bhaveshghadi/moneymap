"""Groceries: the item list, the month's needs against what was bought, items on purchases, reports."""

from collections import defaultdict
from datetime import date

from fastapi import HTTPException, status
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ...core.dates import add_months
from ...core.once import my_turn
from ..auth.models import Setting
from ..categories.models import Category
from ..transactions.models import Transaction, TransactionType, report_date
from ..transactions.names import stand_ins
from .models import GroceryGroup, GroceryItem, GroceryLine, GroceryMonthLine
from .schemas import (
    BudgetInfo,
    GroupOut,
    GroupSpend,
    ItemOut,
    ItemPrices,
    ItemSpend,
    LineIn,
    LineOut,
    MonthOut,
    MonthRow,
    PricePoint,
    PurchaseOut,
    PurchaseSummary,
    ReportOut,
    TrendPoint,
)

STARTER_GROUPS = [
    "Staples & grains",
    "Dals & pulses",
    "Oil & ghee",
    "Dairy",
    "Vegetables",
    "Fruits",
    "Spices",
    "Snacks & drinks",
    "Cleaning",
    "Personal care",
]
SEEDED = "grocery.groups_seeded"
# expense categories whose payments count as grocery spending (besides any payment with items on it)
GROCERY_CATEGORIES = ("groceries", "quick commerce")
# entry unit -> (item unit, thousandths per 1)
ENTRY = {
    "kg": ("kg", 1000),
    "g": ("kg", 1),
    "l": ("l", 1000),
    "ml": ("l", 1),
    "pack": ("pack", 1000),
    "piece": ("piece", 1000),
    "dozen": ("piece", 12000),
}
FLAG_PCT = 10.0  # a price change at least this big is worth pointing out


def _bad(code: int, msg: str) -> HTTPException:
    return HTTPException(code, msg)


def qty_out(milli: int | None) -> float | None:
    return None if milli is None else round(milli / 1000, 3)


def to_milli(qty: float, entry_unit: str, item_unit: str) -> int:
    kind, per = ENTRY[entry_unit]
    if kind != item_unit:
        raise _bad(422, f"{entry_unit} doesn't fit an item counted in {item_unit}")
    return max(1, round(qty * per))


def unit_price(amount: int, milli: int) -> int:
    return round(amount * 1000 / milli) if milli else 0


def month_start(month: str | None) -> date:
    if not month:
        return date.today().replace(day=1)
    try:
        y, m = (int(x) for x in month.split("-"))
        return date(y, m, 1)
    except ValueError:
        raise _bad(422, "Month must look like 2026-12") from None


# ---------------------------------------------------------------- groups & items


def ensure_groups(db: Session) -> None:
    """The starter groups, once per person (renaming or deleting them later sticks)."""
    if db.get(Setting, SEEDED) is not None:
        return
    # the page sends several requests at once: the first adds them and saves, the others find them
    with my_turn("grocery-groups"):
        if db.get(Setting, SEEDED) is not None:
            return
        if db.scalar(select(func.count(GroceryGroup.id))) == 0:
            for i, name in enumerate(STARTER_GROUPS):
                db.add(GroceryGroup(name=name, position=i))
        db.add(Setting(key=SEEDED, value="1"))
        db.commit()


def groups_out(db: Session) -> list[GroupOut]:
    ensure_groups(db)
    counts = dict(db.execute(select(GroceryItem.group_id, func.count()).group_by(GroceryItem.group_id)).all())
    return [
        GroupOut(id=g.id, name=g.name, position=g.position, item_count=counts.get(g.id, 0))
        for g in db.scalars(select(GroceryGroup).order_by(GroceryGroup.position, GroceryGroup.name))
    ]


def _group_names(db: Session) -> dict[int, str]:
    return dict(db.execute(select(GroceryGroup.id, GroceryGroup.name)).all())


def _payee(t: Transaction, fillers: set[str]) -> str | None:
    name = t.destination.name if t.type == TransactionType.withdrawal and t.destination else None
    return None if not name or name.strip().lower() in fillers else name


def item_out(db: Session, it: GroceryItem, groups: dict[int, str] | None = None) -> ItemOut:
    return items_out(db, [it], groups)[0]


def items_out(db: Session, items: list[GroceryItem], groups: dict[int, str] | None = None) -> list[ItemOut]:
    groups = _group_names(db) if groups is None else groups
    ids = [i.id for i in items]
    last: dict[int, tuple[GroceryLine, Transaction]] = {}
    counts: dict[int, int] = defaultdict(int)
    if ids:
        rows = db.execute(
            select(GroceryLine, Transaction)
            .join(Transaction, Transaction.id == GroceryLine.transaction_id)
            .where(GroceryLine.item_id.in_(ids))
            .order_by(Transaction.date, Transaction.id, GroceryLine.position)
        ).unique()
        for line, t in rows:
            last[line.item_id] = (line, t)
            counts[line.item_id] += 1
    fillers = stand_ins(db)
    out = []
    for it in items:
        lt = last.get(it.id)
        out.append(
            ItemOut(
                id=it.id,
                name=it.name,
                group_id=it.group_id,
                group=groups.get(it.group_id) if it.group_id else None,
                unit=it.unit,
                monthly_qty=qty_out(it.monthly_qty),
                expected_price=it.expected_price,
                active=it.active,
                last_price=unit_price(lt[0].amount, lt[0].qty) if lt else None,
                last_bought=lt[1].date if lt else None,
                last_shop=_payee(lt[1], fillers) if lt else None,
                purchases=counts.get(it.id, 0),
            )
        )
    return out


def all_items(db: Session) -> list[ItemOut]:
    ensure_groups(db)
    items = list(db.scalars(select(GroceryItem).order_by(GroceryItem.name)))
    return items_out(db, items)


def find_item(db: Session, name: str) -> GroceryItem | None:
    return db.scalar(select(GroceryItem).where(func.lower(GroceryItem.name) == name.lower()))


def check_group(db: Session, group_id: int | None) -> None:
    if group_id is not None and db.get(GroceryGroup, group_id) is None:
        raise _bad(422, "Unknown group")


# ---------------------------------------------------------------- purchases


def _txn(db: Session, tid: int) -> Transaction:
    t = db.get(Transaction, tid)
    if t is None:
        raise _bad(status.HTTP_404_NOT_FOUND, "Transaction not found")
    if t.type != TransactionType.withdrawal:
        raise _bad(422, "Grocery items go on an expense")
    return t


def set_lines(db: Session, t: Transaction, lines: list[LineIn]) -> None:
    """Replace the items on a purchase. A line naming an item that isn't on your list adds it."""
    for old in db.scalars(select(GroceryLine).where(GroceryLine.transaction_id == t.id)):
        db.delete(old)
    db.flush()
    for i, ln in enumerate(lines):
        if ln.item_id is not None:
            item = db.get(GroceryItem, ln.item_id)
            if item is None:
                raise _bad(422, "Unknown item")
        elif ln.name:
            item = find_item(db, ln.name)
            if item is None:
                check_group(db, ln.group_id)
                item = GroceryItem(name=ln.name, group_id=ln.group_id, unit=ENTRY[ln.unit][0], active=True)
                db.add(item)
                db.flush()
        else:
            raise _bad(422, "Each line needs an item")
        db.add(
            GroceryLine(
                transaction_id=t.id,
                item_id=item.id,
                qty=to_milli(ln.qty, ln.unit, item.unit),
                amount=ln.amount,
                position=i,
            )
        )
    db.flush()


def purchase_out(db: Session, t: Transaction) -> PurchaseOut:
    groups = _group_names(db)
    rows = db.execute(
        select(GroceryLine, GroceryItem)
        .join(GroceryItem, GroceryItem.id == GroceryLine.item_id)
        .where(GroceryLine.transaction_id == t.id)
        .order_by(GroceryLine.position, GroceryLine.id)
    ).all()
    lines = [
        LineOut(
            id=ln.id,
            item_id=it.id,
            name=it.name,
            group=groups.get(it.group_id) if it.group_id else None,
            unit=it.unit,
            qty=qty_out(ln.qty) or 0,
            amount=ln.amount,
            unit_price=unit_price(ln.amount, ln.qty),
        )
        for ln, it in rows
    ]
    itemised = sum(ln.amount for ln in lines)
    return PurchaseOut(
        transaction_id=t.id,
        date=t.date,
        payee=_payee(t, stand_ins(db)),
        account=t.source.name if t.source else "",
        amount=t.amount,
        category=t.category.name if t.category else None,
        description=t.description,
        notes=t.notes,
        tags=[tag.name for tag in t.tags],
        lines=lines,
        itemised=itemised,
        other=t.amount - itemised,
    )


def grocery_category_ids(db: Session) -> list[int]:
    return list(
        db.scalars(
            select(Category.id).where(Category.kind == "expense", func.lower(Category.name).in_(GROCERY_CATEGORIES))
        )
    )


def default_category(db: Session) -> int | None:
    return db.scalar(select(Category.id).where(Category.kind == "expense", func.lower(Category.name) == "groceries"))


# ---------------------------------------------------------------- month


def _grocery_txns(db: Session, start: date, end: date) -> list[Transaction]:
    """Grocery payments counted in [start, end): in a grocery category, or with items on them."""
    has_lines = select(GroceryLine.transaction_id)
    cats = grocery_category_ids(db)
    cond = Transaction.id.in_(has_lines)
    if cats:
        cond = or_(cond, Transaction.category_id.in_(cats))
    return list(
        db.scalars(
            select(Transaction)
            .where(
                Transaction.type == TransactionType.withdrawal.value,
                report_date >= start,
                report_date < end,
                cond,
            )
            .order_by(Transaction.date.desc(), Transaction.id.desc())
        ).unique()
    )


def _lines_in(db: Session, start: date, end: date) -> list[tuple[GroceryLine, GroceryItem, Transaction]]:
    return list(
        db.execute(
            select(GroceryLine, GroceryItem, Transaction)
            .join(GroceryItem, GroceryItem.id == GroceryLine.item_id)
            .join(Transaction, Transaction.id == GroceryLine.transaction_id)
            .where(report_date >= start, report_date < end)
        )
        .unique()
        .all()
    )


def _budget(db: Session, m: date) -> BudgetInfo | None:
    from ..budgets.models import Budget, BudgetCategory
    from ..budgets.service import limit_for, spent_in

    cat = default_category(db)
    if cat is None:
        return None
    b = db.scalar(
        select(Budget)
        .join(BudgetCategory, BudgetCategory.budget_id == Budget.id)
        .where(BudgetCategory.category_id == cat)
    )
    if b is None:
        return None
    lim = limit_for(db, b, m)
    return BudgetInfo(name=b.name, limit=lim.amount if lim else None, spent=spent_in(db, b.id, m))


def month_view(db: Session, month: str | None) -> MonthOut:
    ensure_groups(db)
    m = month_start(month)
    end = add_months(m, 1, 1)
    groups = _group_names(db)
    changes = {c.item_id: c for c in db.scalars(select(GroceryMonthLine).where(GroceryMonthLine.month == m))}
    bought: dict[int, int] = defaultdict(int)
    spent: dict[int, int] = defaultdict(int)
    for ln, _it, _t in _lines_in(db, m, end):
        bought[ln.item_id] += ln.qty
        spent[ln.item_id] += ln.amount
    wanted = {i for i in changes} | set(bought)
    items = [it for it in db.scalars(select(GroceryItem)) if it.id in wanted or (it.active and it.monthly_qty)]
    info = {o.id: o for o in items_out(db, items, groups)}
    rows = []
    for it in items:
        ch = changes.get(it.id)
        standing = it.monthly_qty if it.active and it.monthly_qty else None
        needed = ch.qty if ch is not None and ch.qty is not None else standing
        price = it.expected_price if it.expected_price is not None else info[it.id].last_price
        got = bought.get(it.id, 0)
        left = max((needed or 0) - got, 0)
        ticked = bool(ch and ch.done)
        rows.append(
            MonthRow(
                item_id=it.id,
                name=it.name,
                group_id=it.group_id,
                group=groups.get(it.group_id) if it.group_id else None,
                unit=it.unit,
                standing=qty_out(standing),
                needed=qty_out(needed),
                bought=qty_out(got) or 0,
                spent=spent.get(it.id, 0),
                left=qty_out(left) or 0,
                price=price,
                estimate=round((needed or 0) * price / 1000) if price is not None and needed else None,
                done=ticked or (bool(needed) and got >= (needed or 0)),
                ticked=ticked,
                one_off=standing is None and ch is not None and ch.qty is not None,
                changed=ch is not None and ch.qty is not None and ch.qty != standing,
            )
        )
    order = {g.id: (g.position, g.name) for g in db.scalars(select(GroceryGroup))}
    rows.sort(key=lambda r: (order.get(r.group_id, (10**6, "")), r.name.lower()))
    txns = _grocery_txns(db, m, end)
    itemised = dict(
        db.execute(
            select(GroceryLine.transaction_id, func.sum(GroceryLine.amount))
            .where(GroceryLine.transaction_id.in_([t.id for t in txns]))
            .group_by(GroceryLine.transaction_id)
        ).all()
    )
    counts = dict(
        db.execute(
            select(GroceryLine.transaction_id, func.count())
            .where(GroceryLine.transaction_id.in_([t.id for t in txns]))
            .group_by(GroceryLine.transaction_id)
        ).all()
    )
    fillers = stand_ins(db)
    return MonthOut(
        month=m.strftime("%Y-%m"),
        rows=rows,
        estimate=sum(r.estimate or 0 for r in rows),
        grocery_spend=sum(t.amount for t in txns),
        itemised=sum(int(v or 0) for v in itemised.values()),
        budget=_budget(db, m),
        purchases=[
            PurchaseSummary(
                transaction_id=t.id,
                date=t.date,
                payee=_payee(t, fillers),
                amount=t.amount,
                itemised=int(itemised.get(t.id) or 0),
                line_count=int(counts.get(t.id) or 0),
            )
            for t in txns
        ],
    )


def set_month_line(db: Session, month: str, item_id: int, qty: float | None, done: bool) -> None:
    m = month_start(month)
    if db.get(GroceryItem, item_id) is None:
        raise _bad(404, "Item not found")
    ch = db.scalar(select(GroceryMonthLine).where(GroceryMonthLine.month == m, GroceryMonthLine.item_id == item_id))
    if ch is None:
        ch = GroceryMonthLine(month=m, item_id=item_id)
        db.add(ch)
    ch.qty = None if qty is None else round(qty * 1000)
    ch.done = done
    db.flush()


def clear_month_line(db: Session, month: str, item_id: int) -> None:
    m = month_start(month)
    ch = db.scalar(select(GroceryMonthLine).where(GroceryMonthLine.month == m, GroceryMonthLine.item_id == item_id))
    if ch is not None:
        db.delete(ch)
        db.flush()


# ---------------------------------------------------------------- reports


def report(db: Session, month: str | None) -> ReportOut:
    ensure_groups(db)
    m = month_start(month)
    prev = add_months(m, -1, 1)
    end = add_months(m, 1, 1)
    trend = []
    for k in range(5, -1, -1):
        a = add_months(m, -k, 1)
        b = add_months(a, 1, 1)
        txns = _grocery_txns(db, a, b)
        itemised = sum(ln.amount for ln, _i, _t in _lines_in(db, a, b))
        trend.append(TrendPoint(month=a.strftime("%Y-%m"), spend=sum(t.amount for t in txns), itemised=itemised))
    groups = _group_names(db)

    def per_item(a: date, b: date) -> dict[int, tuple[int, int]]:
        acc: dict[int, list[int]] = defaultdict(lambda: [0, 0])
        for ln, _it, _t in _lines_in(db, a, b):
            acc[ln.item_id][0] += ln.qty
            acc[ln.item_id][1] += ln.amount
        return {k: (v[0], v[1]) for k, v in acc.items()}

    now, before = per_item(m, end), per_item(prev, m)
    items = {it.id: it for it in db.scalars(select(GroceryItem).where(GroceryItem.id.in_(set(now) | set(before))))}
    rows = []
    for iid, it in items.items():
        q, s = now.get(iid, (0, 0))
        pq, ps = before.get(iid, (0, 0))
        rows.append(
            ItemSpend(
                item_id=iid,
                name=it.name,
                group=groups.get(it.group_id) if it.group_id else None,
                unit=it.unit,
                qty=qty_out(q) or 0,
                spent=s,
                avg_price=unit_price(s, q) if q else None,
                prev_qty=qty_out(pq) or 0,
                prev_spent=ps,
                prev_avg_price=unit_price(ps, pq) if pq else None,
            )
        )
    rows.sort(key=lambda r: (-r.spent, -r.prev_spent, r.name.lower()))
    by_group: dict[str, list[int]] = defaultdict(lambda: [0, 0])
    for r in rows:
        g = r.group or "No group"
        by_group[g][0] += r.spent
        by_group[g][1] += r.prev_spent
    return ReportOut(
        month=m.strftime("%Y-%m"),
        trend=trend,
        spend=trend[-1].spend,
        prev_spend=trend[-2].spend,
        groups=sorted(
            (GroupSpend(group=g, spent=v[0], prev=v[1]) for g, v in by_group.items()),
            key=lambda x: (-x.spent, -x.prev),
        ),
        items=rows,
    )


def prices(db: Session, today: date | None = None) -> list[ItemPrices]:
    """Each item's price per unit over the last 12 months; the latest against the 90 days before it."""
    today = today or date.today()
    since = add_months(today.replace(day=1), -11, 1)
    groups = _group_names(db)
    fillers = stand_ins(db)
    pts: dict[int, list[tuple[GroceryLine, Transaction]]] = defaultdict(list)
    items: dict[int, GroceryItem] = {}
    for ln, it, t in db.execute(
        select(GroceryLine, GroceryItem, Transaction)
        .join(GroceryItem, GroceryItem.id == GroceryLine.item_id)
        .join(Transaction, Transaction.id == GroceryLine.transaction_id)
        .where(Transaction.date >= since, GroceryLine.qty > 0, GroceryLine.amount > 0)
        .order_by(Transaction.date, Transaction.id, GroceryLine.position)
    ).unique():
        pts[it.id].append((ln, t))
        items[it.id] = it
    out = []
    for iid, lst in pts.items():
        it = items[iid]
        last_ln, last_t = lst[-1]
        latest = unit_price(last_ln.amount, last_ln.qty)
        # the purchases in the 90 days before the latest one (milk bought weekly compares within the month)
        window = [ln for ln, t in lst[:-1] if 0 <= (last_t.date - t.date).days <= 90]
        q = sum(ln.qty for ln in window)
        before = unit_price(sum(ln.amount for ln in window), q) if q else None
        change = round((latest - before) * 100 / before, 1) if before else None
        out.append(
            ItemPrices(
                item_id=iid,
                name=it.name,
                group=groups.get(it.group_id) if it.group_id else None,
                unit=it.unit,
                points=[
                    PricePoint(
                        date=t.date,
                        unit_price=unit_price(ln.amount, ln.qty),
                        qty=qty_out(ln.qty) or 0,
                        shop=_payee(t, fillers),
                    )
                    for ln, t in lst
                ],
                latest=latest,
                before=before,
                change_pct=change,
            )
        )
    # biggest changes first (up or down), then the rest by name
    out.sort(key=lambda p: (-(abs(p.change_pct) if p.change_pct is not None else -1), p.name.lower()))
    return out
