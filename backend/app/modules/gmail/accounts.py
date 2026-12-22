"""Which bank account or card an Inbox item (email or SMS) is about."""

from collections import Counter

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..accounts.models import BALANCE_TYPES, Account, AccountType
from ..transactions.models import Transaction
from .alerts import find_last4
from .models import GmailMessage
from .schemas import InboxAccount

CARD = str(AccountType.credit_card)
TYPES = [str(t) for t in BALANCE_TYPES] + [CARD]


class AccountFinder:
    """Your bank, cash and card accounts, read once and matched against many items."""

    def __init__(self, db: Session):
        from ..cards.models import card_numbers

        self.db = db
        self.accounts = {a.id: a for a in db.scalars(select(Account).where(Account.type.in_(TYPES)))}
        cards = card_numbers(db)
        self.numbers = {
            a.id: {(a.account_number or "").replace(" ", ""), *cards.get(a.id, ())}
            for a in self.accounts.values()
            if a.active
        }

    def by_last4(self, last4: str) -> int | None:
        """The one active account whose number (or a card's last 4 digits, its own or a linked card's)
        ends in `last4`; None when there's none or more than one.
        SMS alerts often give only 3 digits ("A/c XX123"), so it's "ends with", not "equals"."""
        found = [aid for aid, numbers in self.numbers.items() if any(n.endswith(last4) for n in numbers)]
        return found[0] if len(found) == 1 else None

    def of(self, messages: list[GmailMessage]) -> dict[str, set[int]]:
        """Item id -> its accounts: the ones of the transactions recorded from it (a card bill has two),
        else of the statement read from it, else the one whose number is in the text."""
        from ..statements.models import StatementImport

        out: dict[str, set[int]] = {m.id: set() for m in messages}
        for mid, *sides in self.db.execute(
            select(Transaction.gmail_message_id, Transaction.source_id, Transaction.destination_id).where(
                Transaction.gmail_message_id.is_not(None)
            )
        ):
            if mid in out:
                out[mid].update(x for x in sides if x in self.accounts)
        statements: dict[str, set[int]] = {}
        for mid, aid in self.db.execute(
            select(StatementImport.gmail_message_id, StatementImport.account_id).where(
                StatementImport.gmail_message_id.is_not(None)
            )
        ):
            if aid in self.accounts:
                statements.setdefault(mid, set()).add(aid)
        for m in messages:
            if out[m.id]:
                continue
            if m.id in statements:
                out[m.id] = statements[m.id]
                continue
            last4 = find_last4(m.subject, m.body_text or m.snippet)
            aid = self.by_last4(last4) if last4 else None
            if aid is not None:
                out[m.id] = {aid}
        return out

    def is_card(self, aid: int) -> bool:
        return self.accounts[aid].type == CARD

    def wanted(self, ids: set[int], choice: str) -> bool:
        """Does an item with these accounts pass the filter: bank | card | none | an account id?"""
        if choice == "none":
            return not ids
        if choice in ("bank", "card"):
            return any(self.is_card(i) == (choice == "card") for i in ids)
        return int(choice) in ids

    def ref(self, aid: int, count: int = 0) -> InboxAccount:
        return InboxAccount(id=aid, name=self.accounts[aid].name, card=self.is_card(aid), count=count)

    def options(self, found: dict[str, set[int]], choice: str | None) -> list[InboxAccount]:
        """The accounts to offer in the filter, with how many items each has (the chosen one even at 0)."""
        n = Counter(i for ids in found.values() for i in ids)
        if choice and choice.isdigit() and int(choice) in self.accounts:
            n[int(choice)] += 0
        return sorted((self.ref(i, c) for i, c in n.items()), key=lambda a: (a.card, a.name.lower()))
