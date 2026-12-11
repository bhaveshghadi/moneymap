"""Spend analysis for the Transactions page: what came in, went out and was invested over a period
(optionally for one account), the trend, where the money went, and how that compares with the
same length of time just before.

Spending is expenses only: transfers (a card bill paid from the bank, money moved to savings) are
not spending, so a card purchase counts once, when it was made. Invested = money moved into an
investment account. A transaction marked to count for another month (counts_for) is filed on that
month's first day. With no dates, the period is all time (first transaction to today), with nothing
to compare against."""

from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import and_, func, select
from sqlalchemy.orm import Session, aliased

from ..accounts.models import Account, AccountType
from ..categories.models import Category
from .models import Transaction, TransactionType, report_date
from .schemas import (
    Analysis,
    AnalysisCategory,
    AnalysisPayee,
    AnalysisPoint,
    AnalysisTotals,
    AnalysisUpcoming,
)
from .service import FALLBACK, txn_out

W, D, T = TransactionType.withdrawal.value, TransactionType.deposit.value, TransactionType.transfer.value


def _period(date_from: date | None, date_to: date | None, today: date) -> tuple[date, date]:
    start = date_from or (date_to or today).replace(day=1)
    end = date_to or today
    return (start, end) if start <= end else (end, start)


def _step(days: int) -> str:
    return "day" if days <= 45 else "week" if days <= 200 else "month"


def _bucket(d: date, step: str) -> date:
    if step == "day":
        return d
    if step == "week":
        return d - timedelta(days=d.weekday())
    return d.replace(day=1)


def _buckets(start: date, end: date, step: str) -> list[date]:
    out, d = [], _bucket(start, step)
    while d <= end:
        out.append(d)
        if step == "day":
            d += timedelta(days=1)
        elif step == "week":
            d += timedelta(days=7)
        else:
            d = (d.replace(day=28) + timedelta(days=4)).replace(day=1)
    return out


def _in(account_id: int | None, start: date, end: date):  # noqa: ANN202
    """Income: into the account (or any account)."""
    c = [Transaction.type == D, report_date >= start, report_date <= end]
    if account_id:
        c.append(Transaction.destination_id == account_id)
    return and_(*c)


def _out(account_id: int | None, start: date, end: date):  # noqa: ANN202
    c = [Transaction.type == W, report_date >= start, report_date <= end]
    if account_id:
        c.append(Transaction.source_id == account_id)
    return and_(*c)


def _invested_q(account_id: int | None, start: date, end: date):  # noqa: ANN202
    dest = aliased(Account)
    src = aliased(Account)
    q = (
        select(report_date, Transaction.amount)
        .join(dest, Transaction.destination_id == dest.id)
        .join(src, Transaction.source_id == src.id)
        .where(
            Transaction.type == T,
            dest.type == AccountType.investment.value,
            src.type != AccountType.investment.value,
            report_date >= start,
            report_date <= end,
        )
    )
    return q.where(Transaction.source_id == account_id) if account_id else q


def _totals(db: Session, account_id: int | None, start: date, end: date) -> AnalysisTotals:
    inflow = db.scalar(select(func.coalesce(func.sum(Transaction.amount), 0)).where(_in(account_id, start, end)))
    outflow = db.scalar(select(func.coalesce(func.sum(Transaction.amount), 0)).where(_out(account_id, start, end)))
    invested = sum(a for _, a in db.execute(_invested_q(account_id, start, end)))
    return AnalysisTotals(inflow=int(inflow), outflow=int(outflow), net=int(inflow) - int(outflow), invested=invested)


def _by_category(db: Session, account_id: int | None, start: date, end: date) -> dict[int | None, int]:
    return {
        cid: int(amount)
        for cid, amount in db.execute(
            select(Transaction.category_id, func.sum(Transaction.amount))
            .where(_out(account_id, start, end))
            .group_by(Transaction.category_id)
        )
    }


def analysis(
    db: Session, account_id: int | None, date_from: date | None, date_to: date | None, today: date | None = None
) -> Analysis:
    today = today or date.today()
    all_time = date_from is None and date_to is None
    if all_time:
        first = db.scalar(select(func.min(report_date)))
        start, end = min(first or today, today), today
    else:
        start, end = _period(date_from, date_to, today)
    days = (end - start).days + 1
    prev_end = start - timedelta(days=1)
    prev_start = prev_end - timedelta(days=days - 1)

    totals = _totals(db, account_id, start, end)
    none = AnalysisTotals(inflow=0, outflow=0, net=0, invested=0)
    previous = none if all_time else _totals(db, account_id, prev_start, prev_end)

    # the trend: in / out / invested per day, week or month
    step = _step(days)
    points: dict[date, list[int]] = {b: [0, 0, 0] for b in _buckets(start, end, step)}
    for d, amount, t in db.execute(
        select(report_date, Transaction.amount, Transaction.type).where(
            _in(account_id, start, end) | _out(account_id, start, end)
        )
    ):
        points.setdefault(_bucket(d, step), [0, 0, 0])[0 if t == D else 1] += amount
    for d, amount in db.execute(_invested_q(account_id, start, end)):
        points.setdefault(_bucket(d, step), [0, 0, 0])[2] += amount
    trend = [AnalysisPoint(start=b, inflow=v[0], outflow=v[1], invested=v[2]) for b, v in sorted(points.items())]

    # where it went, against the period before
    cats = {c.id: c for c in db.scalars(select(Category))}
    now_cat = _by_category(db, account_id, start, end)
    prev_cat = {} if all_time else _by_category(db, account_id, prev_start, prev_end)
    categories = []
    essential = 0
    for cid, amount in sorted(now_cat.items(), key=lambda kv: -kv[1]):
        c = cats.get(cid) if cid is not None else None
        if c is not None and c.essential:
            essential += amount
        categories.append(
            AnalysisCategory(
                id=cid,
                name=c.name if c else "Uncategorised",
                icon=c.icon if c else "circle-help",
                color=c.color if c else "slate",
                essential=bool(c and c.essential),
                amount=amount,
                pct=round(amount * 100 / totals.outflow, 2) if totals.outflow else 0,
                previous=prev_cat.get(cid, 0),
            )
        )

    # who it went to (real payees only: a stand-in named after a category isn't one)
    names = {c.name.lower() for c in cats.values()} | {n.lower() for n in FALLBACK.values()}
    payees = []
    for pid, name, amount, n in db.execute(
        select(Account.id, Account.name, func.sum(Transaction.amount), func.count(Transaction.id))
        .join(Account, Transaction.destination_id == Account.id)
        .where(_out(account_id, start, end))
        .group_by(Account.id, Account.name)
        .order_by(func.sum(Transaction.amount).desc())
    ):
        if name.lower() in names:
            continue
        payees.append(AnalysisPayee(account_id=pid, name=name, amount=int(amount), count=int(n)))
        if len(payees) == 5:
            break

    biggest = db.scalars(
        select(Transaction).where(_out(account_id, start, end)).order_by(Transaction.amount.desc()).limit(3)
    ).unique()

    return Analysis(
        date_from=start,
        date_to=end,
        all_time=all_time,
        previous_from=prev_start,
        previous_to=prev_end,
        step=step,
        totals=totals,
        previous=previous,
        trend=trend,
        categories=categories,
        essential=essential,
        non_essential=totals.outflow - essential,
        payees=payees,
        biggest=[txn_out(t) for t in biggest],
        upcoming=_upcoming(db, today),
    )


def _upcoming(db: Session, today: date) -> list[AnalysisUpcoming]:
    """Bills, card payments, loan EMIs and investment dues in the next 30 days (and overdue ones)."""
    from ..bills.service import upcoming as bills_upcoming
    from ..cards.service import card_dues
    from ..investments.service import all_investments, investment_dues
    from ..loans.service import loan_dues

    out: list[AnalysisUpcoming] = []
    for b in bills_upcoming(db, days=30):
        out.append(AnalysisUpcoming(kind="bill", name=b.name, date=b.due, amount=b.expected, href="/bills"))
    for c in card_dues(db, days=30):
        label = f"{c.name}{f' ··{c.last4}' if c.last4 else ''}"
        out.append(AnalysisUpcoming(kind="card", name=label, date=c.due_date, amount=c.amount, href="/credit-cards"))
    for loan in loan_dues(db, days=30):
        out.append(
            AnalysisUpcoming(
                kind="emi", name=f"{loan.name} · EMI {loan.n}/{loan.tenure}", date=loan.date, amount=loan.amount,
                href=f"/loans/{loan.loan_id}",
            )
        )  # fmt: skip
    for d in investment_dues(all_investments(db), 30, today):
        out.append(
            AnalysisUpcoming(
                kind="investment", name=d.name, date=d.date, amount=d.amount, href=f"/investments/{d.account_id}"
            )
        )
    by_day: dict[date, list[AnalysisUpcoming]] = defaultdict(list)
    for u in out:
        by_day[u.date].append(u)
    return [u for d in sorted(by_day) for u in by_day[d]][:8]
