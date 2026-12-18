from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import FileResponse
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ...db import get_db
from ..accounts.models import BALANCE_TYPES, Account, AccountType
from ..auth.security import current_user
from ..transactions.models import Transaction
from ..transactions.service import txn_out
from .alerts import parse_alert
from .fetch import attachments_dir
from .models import GmailAttachment, GmailMessage
from .schemas import AlertSuggestionOut, InboxDetail, InboxItem, InboxPage, InboxStatusIn

router = APIRouter(prefix="/inbox", tags=["inbox"], dependencies=[Depends(current_user)])

# Types that are safe to show inline in the browser; everything else downloads.
INLINE_TYPES = {"application/pdf", "image/png", "image/jpeg", "image/gif", "text/plain"}


def _counts(db: Session) -> dict[str, int]:
    base = {"new": 0, "handled": 0, "ignored": 0}
    base.update(dict(db.execute(select(GmailMessage.status, func.count()).group_by(GmailMessage.status)).all()))
    return base


def _linked(db: Session, ids: list[str]) -> dict[str, int]:
    if not ids:
        return {}
    return dict(
        db.execute(
            select(Transaction.gmail_message_id, func.count())
            .where(Transaction.gmail_message_id.in_(ids))
            .group_by(Transaction.gmail_message_id)
        ).all()
    )


def account_for_last4(db: Session, last4: str) -> int | None:
    """The one active bank, cash or credit card account whose number (or a card's last 4 digits, its
    own or a linked card's) ends in `last4`; None when there's none or more than one.
    SMS alerts often give only 3 digits ("A/c XX123"), so it's "ends with", not "equals"."""
    from ..cards.models import card_numbers

    cards = card_numbers(db)
    types = [str(t) for t in BALANCE_TYPES] + [str(AccountType.credit_card)]
    matches = [
        a.id
        for a in db.scalars(select(Account).where(Account.type.in_(types), Account.active.is_(True)))
        if (a.account_number or "").replace(" ", "").endswith(last4)
        or any(n.endswith(last4) for n in cards.get(a.id, ()))
    ]
    return matches[0] if len(matches) == 1 else None


def suggestion_for(db: Session, m: GmailMessage, guess: bool = True) -> AlertSuggestionOut | None:
    """Transaction pre-fill for an alert email; None for statements and other emails.
    `guess`: with no rule, the category from your past transactions or common merchants."""
    if m.attachments and m.doc_type != "transaction_alert":
        return None  # statements come with a PDF — that's for statement import
    s = parse_alert(m.subject, m.body_text or m.snippet, m.sent_at)
    if s is None:
        return None
    account_id = account_for_last4(db, s.account_last4) if s.account_last4 else None
    from ..categories.models import Category
    from ..rules.engine import Probe, active_rules, plan_for

    merchant = s.merchant or ""
    plan = plan_for(
        Probe(
            type=s.type,
            amount=s.amount or 0,
            description=f"{merchant} {m.subject or ''}",
            payee=merchant,
            account_ids={account_id} if account_id else set(),
        ),
        active_rules(db),
    )
    cat = db.get(Category, plan.category_id) if plan.category_id else None
    wanted = "expense" if s.type == "withdrawal" else "income"
    if (cat is None or cat.kind != wanted) and guess and merchant:
        from ..categories.suggest import suggest

        best = suggest(db, merchant, s.type, s.amount or 0, account_id, limit=1, rules=False)
        cat = db.get(Category, best[0].category_id) if best else None
    return AlertSuggestionOut(
        type=s.type,
        amount=s.amount,
        date=s.date,
        merchant=s.merchant,
        account_last4=s.account_last4,
        account_id=account_id,
        category_id=cat.id if cat is not None and cat.kind == wanted else None,
        payee=plan.payee,
        rule=plan.title,
        foreign_currency=s.foreign_currency,
        foreign_amount=s.foreign_amount,
    )


@router.get("/counts")
def counts(db: Session = Depends(get_db)) -> dict[str, int]:
    return _counts(db)


@router.get("", response_model=InboxPage)
def list_inbox(
    status_: str = Query(default="new", alias="status", pattern="^(new|handled|ignored|all)$"),
    q: str | None = Query(default=None, max_length=200),
    mailbox_id: int | None = Query(default=None),  # only the emails from this Gmail account
    source: str | None = Query(default=None, pattern="^(email|sms)$"),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
) -> InboxPage:
    """Fetched emails, newest first (default: the ones still to deal with)."""
    query = select(GmailMessage)
    if status_ != "all":
        query = query.where(GmailMessage.status == status_)
    if mailbox_id is not None:
        query = query.where(GmailMessage.mailbox_id == mailbox_id)
    if source:
        query = query.where(GmailMessage.source == source)
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.where(
            or_(GmailMessage.subject.ilike(like), GmailMessage.from_addr.ilike(like), GmailMessage.snippet.ilike(like))
        )
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    rows = list(db.scalars(query.order_by(GmailMessage.sent_at.desc()).limit(limit).offset(offset)))
    linked = _linked(db, [m.id for m in rows])
    items = []
    for m in rows:
        item = InboxItem.model_validate(m)
        item.transaction_count = linked.get(m.id, 0)
        item.is_alert = suggestion_for(db, m, guess=False) is not None
        items.append(item)
    return InboxPage(items=items, total=total, counts=_counts(db))


def _get(db: Session, mid: str) -> GmailMessage:
    m = db.get(GmailMessage, mid)
    if m is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Email not found")
    return m


def _detail(db: Session, m: GmailMessage) -> InboxDetail:
    out = InboxDetail.model_validate(m)
    txns = list(
        db.scalars(select(Transaction).where(Transaction.gmail_message_id == m.id).order_by(Transaction.date)).unique()
    )
    out.transactions = [txn_out(t) for t in txns]
    out.transaction_count = len(txns)
    out.suggestion = suggestion_for(db, m)
    out.is_alert = out.suggestion is not None
    if out.suggestion is not None and not txns:
        out.looks_recorded = [txn_out(t) for t in looks_recorded(db, out.suggestion)]
    return out


def looks_recorded(db: Session, s: AlertSuggestionOut) -> list[Transaction]:
    """Transactions already in MoneyMap that may be this alert: same amount (or, for a foreign payment
    without rupees, the same foreign amount) and direction within 2 days
    (and the same account, when the alert's account is known) — and not paid to someone else
    (when both name who was paid, the names share a word)."""
    same = (
        Transaction.amount == s.amount
        if s.amount is not None
        else (Transaction.foreign_currency == s.foreign_currency) & (Transaction.foreign_amount == s.foreign_amount)
    )
    q = select(Transaction).where(
        same,
        Transaction.type == s.type,
        Transaction.date.between(s.date - timedelta(days=2), s.date + timedelta(days=2)),
    )
    if s.account_id is not None:
        side = Transaction.source_id if s.type == "withdrawal" else Transaction.destination_id
        q = q.where(side == s.account_id)
    from ..transactions.names import names_differ, payee_text, stand_ins

    fillers = stand_ins(db)
    found = db.scalars(q.order_by(Transaction.date.desc()).limit(20)).unique()
    return [t for t in found if not names_differ(s.merchant, payee_text(t, fillers))][:3]


@router.get("/{mid}", response_model=InboxDetail)
def get_message(mid: str, db: Session = Depends(get_db)) -> InboxDetail:
    """One email with its body, attachments, linked transactions and (for alerts) a suggestion."""
    return _detail(db, _get(db, mid))


@router.patch("/{mid}", response_model=InboxDetail)
def set_status(mid: str, body: InboxStatusIn, db: Session = Depends(get_db)) -> InboxDetail:
    """Ignore an email, or restore it (it becomes 'handled' again if transactions link to it)."""
    m = _get(db, mid)
    if body.status == "ignored":
        m.status = "ignored"
    else:
        linked = db.scalar(select(func.count(Transaction.id)).where(Transaction.gmail_message_id == m.id))
        m.status = "handled" if linked else "new"
    db.commit()
    return _detail(db, m)


@router.get("/{mid}/attachments/{aid}")
def get_attachment(mid: str, aid: int, download: bool = False, db: Session = Depends(get_db)) -> FileResponse:
    att = db.get(GmailAttachment, aid)
    if att is None or att.message_id != mid:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment not found")
    folder = attachments_dir().resolve()
    path = (folder / att.path).resolve()
    if folder not in path.parents or not path.exists():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment file is missing")
    mime = att.mime_type or "application/octet-stream"
    inline = not download and mime in INLINE_TYPES
    headers = {"X-Content-Type-Options": "nosniff"}
    # Chrome won't run its PDF viewer on a sandboxed page, so PDFs skip the sandbox; everything else keeps it.
    if mime != "application/pdf":
        headers["Content-Security-Policy"] = "sandbox"
    return FileResponse(
        path,
        media_type=mime,
        filename=att.filename,
        content_disposition_type="inline" if inline else "attachment",
        headers=headers,
    )
