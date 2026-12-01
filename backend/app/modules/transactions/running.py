"""The balance after each transaction on one account, like a bank statement's Balance column, and a
check against the balance the bank printed on imported statements.

Worked out from every transaction on the account (not only the ones on screen), oldest first —
date, then the order they were added — starting from the opening balance, the same way the
account's balance is: so the newest row always equals the balance on the Accounts page.

Banks may order transactions within a day differently, so a statement balance counts as matching
when the day could reach it in some order of that day's transactions."""

from collections import defaultdict
from datetime import date

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..accounts.models import BALANCE_TYPES, Account, AccountType
from .models import Transaction

RUNNING_TYPES = BALANCE_TYPES | {AccountType.credit_card}


MAX_STATES = 50_000  # a day with very many transactions: only the balances in MoneyMap's own order count


class Running:
    """Balance after each transaction, and what each day could have passed through."""

    def __init__(self, db: Session, account: Account) -> None:
        rows = db.execute(
            select(Transaction.id, Transaction.date, Transaction.amount, Transaction.source_id)
            .where(or_(Transaction.source_id == account.id, Transaction.destination_id == account.id))
            .order_by(Transaction.date, Transaction.id)
        ).all()
        bal = account.opening_balance or 0
        self.after: dict[int, int] = {}
        self._start: dict[date, int] = {}  # balance before the day's first transaction
        self._amounts: dict[date, list[int]] = defaultdict(list)
        self._seen: dict[date, set[int]] = defaultdict(set)
        for tid, d, amount, source_id in rows:
            self._start.setdefault(d, bal)
            signed = -amount if source_id == account.id else amount
            bal += signed
            self.after[tid] = bal
            self._amounts[d].append(signed)
            self._seen[d].add(bal)
        self._reachable: dict[date, set[int]] = {}

    def matches(self, d: date, printed: int) -> bool:
        """The bank's balance is one the day could reach, whatever order the bank put that day's
        transactions in (the start of the day plus some of them)."""
        if printed in self._seen.get(d, set()):
            return True
        if d not in self._start:
            return False
        if d not in self._reachable:
            sums = {0}
            for amt in self._amounts[d]:
                sums |= {x + amt for x in sums}
                if len(sums) > MAX_STATES:
                    sums = set()
                    break
            self._reachable[d] = {self._start[d] + x for x in sums}
        return printed in self._reachable[d]


def statement_balances(db: Session, account_id: int, txn_ids: list[int]) -> dict[int, int]:
    """The balance a bank statement printed next to each of these transactions (imported from it,
    or found already recorded when it was read)."""
    from ..statements.models import StatementImport, StatementRow  # statements imports this module

    if not txn_ids:
        return {}
    out: dict[int, int] = {}
    q = (
        select(StatementRow.transaction_id, StatementRow.duplicate_of, StatementRow.balance)
        .join(StatementImport, StatementRow.import_id == StatementImport.id)
        .where(
            StatementImport.account_id == account_id,
            StatementRow.balance.is_not(None),
            or_(StatementRow.transaction_id.in_(txn_ids), StatementRow.duplicate_of.in_(txn_ids)),
        )
        .order_by(StatementRow.id.desc())  # the newest statement's figure wins
    )
    for tid, dup, balance in db.execute(q):
        key = tid if tid in txn_ids else dup
        out.setdefault(key, balance)
    return out
