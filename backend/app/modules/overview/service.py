"""The numbers behind the Overview: what you own and owe now, six months of income and spending,
spending day by day, and the net worth kept once a day."""

import logging
import threading
from dataclasses import dataclass
from datetime import date, timedelta

from sqlalchemy import func, select
from sqlalchemy.dialects.sqlite import insert
from sqlalchemy.orm import Session

from ...config import get_settings
from ...core.dates import add_months
from ..accounts.models import BALANCE_TYPES, Account
from ..accounts.schemas import AccountOut
from ..accounts.service import account_out, account_stats
from ..cards.service import all_cards
from ..investments.schemas import InvestmentSummary
from ..investments.service import summary as investment_summary
from ..loans.service import all_loans
from ..people.service import kept_total
from ..transactions.models import Transaction, TransactionType, report_date
from .models import NetWorthDay
from .schemas import MonthBefore, MonthTotals

log = logging.getLogger("moneymap.overview")
W, D = TransactionType.withdrawal.value, TransactionType.deposit.value


@dataclass
class Balances:
    accounts: list[AccountOut]  # active bank and cash accounts
    investments: InvestmentSummary
    cards_owed: int
    loans_owed: int
    kept: int  # other people's money in your accounts

    @property
    def bank_cash(self) -> int:
        return sum(a.balance for a in self.accounts)

    @property
    def net_worth(self) -> int:
        return self.bank_cash + self.investments.value - self.cards_owed - self.loans_owed - self.kept


def balances(db: Session) -> Balances:
    rows = list(
        db.scalars(
            select(Account)
            .where(Account.type.in_([str(t) for t in BALANCE_TYPES]), Account.active.is_(True))
            .order_by(Account.type, func.lower(Account.name))
        )
    )
    stats = account_stats(db, [a.id for a in rows])
    return Balances(
        accounts=[account_out(a, stats.get(a.id)) for a in rows],
        investments=investment_summary(db),
        cards_owed=sum(c.owed + c.emi_outstanding for c in all_cards(db, include_inactive=False)),
        loans_owed=sum(x.outstanding for x in all_loans(db, active_only=True)),
        kept=kept_total(db),
    )


@dataclass
class Flow:
    months: list[MonthTotals]
    before: MonthBefore
    pace: list[int]
    pace_before: list[int]


def flow(db: Session, start: date, end: date, today: date | None = None, count: int = 6) -> Flow:
    """Income and spending of the `count` months up to the one starting at `start` (`end` = the next
    month's first day), and the running total of spending per day for that month and the one before."""
    today = today or date.today()
    first = add_months(start, 1 - count)
    totals: dict[tuple[date, str], int] = {}
    per_day: dict[date, int] = {}
    earned: dict[date, int] = {}
    for d, type_, amount in db.execute(
        select(report_date, Transaction.type, func.sum(Transaction.amount))
        .where(report_date >= first, report_date < end, Transaction.type.in_([W, D]))
        .group_by(report_date, Transaction.type)
    ):
        key = (d.replace(day=1), type_)
        totals[key] = totals.get(key, 0) + int(amount)
        if type_ == W:
            per_day[d] = int(amount)
        else:
            earned[d] = int(amount)

    def running(a: date, last: date) -> list[int]:
        out, total = [], 0
        while a <= last:
            total += per_day.get(a, 0)
            out.append(total)
            a += timedelta(days=1)
        return out

    last = end - timedelta(days=1)
    if start <= today <= last:  # up to today, or the last expense already dated after it
        last = max([today, *(d for d in per_day if d >= start)])
    prev_start, prev_last = add_months(start, -1), start - timedelta(days=1)
    over = last == end - timedelta(days=1)
    through = prev_last if over else min(prev_last, add_months(last, -1))
    months = [add_months(first, i) for i in range(count)]
    return Flow(
        months=[
            MonthTotals(month=f"{m:%Y-%m}", income=totals.get((m, D), 0), spending=totals.get((m, W), 0))
            for m in months
        ],
        before=MonthBefore(
            through=through,
            income=sum(v for d, v in earned.items() if prev_start <= d <= through),
            spending=sum(v for d, v in per_day.items() if prev_start <= d <= through),
        ),
        pace=running(start, last),
        pace_before=running(prev_start, prev_last),
    )


def record_today(db: Session, b: Balances, today: date | None = None) -> None:
    """Keep today's net worth; the last one of the day stays."""
    day = today or date.today()
    values = {
        "net_worth": b.net_worth,
        "bank_cash": b.bank_cash,
        "investments": b.investments.value,
        "cards_owed": b.cards_owed,
        "loans_owed": b.loans_owed,
        "kept": b.kept,
    }
    row = db.get(NetWorthDay, day)
    if row is not None and all(getattr(row, k) == v for k, v in values.items()):
        return
    # one statement: two requests at once both succeed
    db.execute(insert(NetWorthDay).values(day=day, **values).on_conflict_do_update(index_elements=["day"], set_=values))
    db.commit()


def net_worth_before(db: Session, today: date | None = None) -> NetWorthDay | None:
    """What this month's change is measured from: the last day kept before the month began, or (none yet)
    the first day kept in it."""
    today = today or date.today()
    earlier = db.scalar(
        select(NetWorthDay).where(NetWorthDay.day < today.replace(day=1)).order_by(NetWorthDay.day.desc()).limit(1)
    )
    return earlier or db.scalar(select(NetWorthDay).where(NetWorthDay.day < today).order_by(NetWorthDay.day).limit(1))


def start_daily_record() -> threading.Event | None:
    """A background thread that keeps everyone's net worth, also on days nobody opens the Overview."""
    if not get_settings().net_worth_daily:
        return None
    from ...core.users import all_user_ids
    from ...db import SessionLocal, as_user

    stop = threading.Event()

    def loop() -> None:
        while not stop.wait(90):  # first a minute and a half after start, then hourly
            for uid in all_user_ids():
                try:
                    with as_user(uid), SessionLocal() as db:
                        if db.scalar(select(Account.id).limit(1)) is not None:
                            record_today(db, balances(db))
                except Exception:
                    log.exception("Keeping the net worth failed for user %s", uid)
            stop.wait(3600 - 90)

    threading.Thread(target=loop, name="net-worth", daemon=True).start()
    return stop
