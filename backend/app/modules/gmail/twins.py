"""The same payment arriving twice: once as a bank SMS, once as an alert email.

The second to arrive is set aside (status "ignored", twin_id = the first) so it isn't recorded twice.
It stays in the Inbox under Ignored and can be restored there.
"""

from datetime import timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from ..transactions.names import names_differ
from .alerts import AlertSuggestion, parse_alert
from .models import GmailMessage

WINDOW = timedelta(minutes=30)


def _read(m: GmailMessage) -> AlertSuggestion | None:
    return parse_alert(m.subject, m.body_text or m.snippet, m.sent_at)


def find_twin(db: Session, m: GmailMessage) -> GmailMessage | None:
    """An item from the other source (SMS vs email) for the same payment: same amount and direction,
    sent within 30 minutes, not for a different account and not to someone else (when both name one)."""
    me = _read(m)
    if me is None or m.sent_at is None:
        return None
    rows = db.scalars(
        select(GmailMessage)
        .where(
            GmailMessage.id != m.id,
            GmailMessage.source != m.source,
            GmailMessage.twin_id.is_(None),
            GmailMessage.sent_at.between(m.sent_at - WINDOW, m.sent_at + WINDOW),
        )
        .order_by(GmailMessage.sent_at)
    )
    for other in rows:
        it = _read(other)
        if it is None or it.type != me.type:
            continue
        if me.amount is not None and it.amount is not None:
            if it.amount != me.amount:
                continue
        elif not me.foreign_amount or (it.foreign_currency, it.foreign_amount) != (
            me.foreign_currency,
            me.foreign_amount,
        ):
            continue  # a foreign payment: the same currency and amount
        if me.account_last4 and it.account_last4 and not _same_card(db, me.account_last4, it.account_last4):
            continue
        if names_differ(me.merchant, it.merchant):
            continue  # same amount, different payee: two payments
        return other
    return None


def _same_card(db: Session, a: str, b: str) -> bool:
    """Same digits (an SMS may give only the last 3: "XX123" is "1123"), or a card's own number
    and one of its linked cards'."""
    if a.endswith(b) or b.endswith(a):
        return True
    from ..cards.models import card_numbers

    def has(nums: set[str], x: str) -> bool:
        return any(n.endswith(x) for n in nums)

    return any(has(nums, a) and has(nums, b) for nums in card_numbers(db).values())


def set_aside_if_twin(db: Session, m: GmailMessage) -> bool:
    """Mark a just-added item (still "new") as the twin of one already there. The caller commits."""
    if m.status != "new":
        return False
    db.flush()
    twin = find_twin(db, m)
    if twin is None:
        return False
    m.status = "ignored"
    m.twin_id = twin.id
    return True
