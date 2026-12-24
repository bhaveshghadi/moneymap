from datetime import date as Date
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from ...core.schemas import ORM
from ..transactions.schemas import TransactionOut


class GmailConnectIn(BaseModel):
    origin: str = Field(max_length=255)  # the browser's origin, for the loopback redirect


class GmailPasteIn(BaseModel):
    url: str = Field(max_length=4000)


class GmailConnectOut(BaseModel):
    url: str  # Google's consent page
    redirect_uri: str
    direct: bool  # False: the browser isn't on the server's machine — paste the URL back


class GmailMailboxOut(BaseModel):
    id: int
    email: str | None
    connected: bool
    connected_at: str | None = None
    last_fetch_to: Date | None = None
    emails: int = 0  # fetched into the Inbox from this account


class GmailStatus(BaseModel):
    client_configured: bool
    client_from_env: bool = False  # always the source now: MONEYMAP_GOOGLE_CLIENT_JSON in .env
    client_env_error: str | None = None  # set but unreadable
    client_id_hint: str | None = None
    connected: bool  # at least one account connected
    email: str | None = None  # the first connected account
    connected_at: str | None = None
    last_fetch_to: Date | None = None  # the earliest "fetched up to" of the connected accounts
    mailboxes: list[GmailMailboxOut] = []
    consent_threshold_mb: int


class GmailProvider(BaseModel):
    id: str
    provider_id: str
    name: str
    doc_type: str  # readable kind
    kind: str  # bank_statement | credit_card_statement | loan_statement | mf_statement | transaction_alert


class GmailEstimateIn(BaseModel):
    template_ids: list[str] = []
    custom: list[str] = []
    date_from: Date
    date_to: Date
    mailbox_ids: list[int] | None = None  # the accounts to search (None: every connected one)


class GmailDisconnectIn(BaseModel):
    mailbox_id: int | None = None  # None: every account


class GmailRunOut(ORM):
    id: int
    status: str
    date_from: Date
    date_to: Date
    queries: list[dict]
    mailbox_ids: list[int] = []
    found: list[dict] = []  # {id, q, mb, mailbox, from, subject, date, size, known, dup}
    matched_count: int
    new_count: int
    bytes_estimated: int
    bytes_human: str = ""
    consent_required: bool = False
    message_count: int
    attachment_count: int
    bytes_downloaded: int
    progress: str | None
    error: str | None


class GmailStartIn(BaseModel):
    consent: bool = False
    ids: list[str] | None = None  # only these emails (None: every new one found)


class AttachmentOut(ORM):
    id: int
    filename: str
    mime_type: str | None
    size: int


class InboxAccount(BaseModel):
    """A bank account or card an Inbox item is about."""

    id: int
    name: str
    card: bool  # a credit card (else bank / cash)
    count: int = 0  # items, in the filter's list


class InboxItem(ORM):
    id: str
    mailbox_id: int | None = None
    mailbox_email: str | None = None  # the Gmail account it came from
    from_addr: str | None
    subject: str | None
    sent_at: datetime | None
    snippet: str | None
    provider_id: str | None
    doc_type: str | None
    status: str
    source: str = "email"  # email | sms
    twin_id: str | None = None  # same payment as this Inbox item (SMS vs email); set aside as ignored
    attachments: list[AttachmentOut]
    transaction_count: int = 0
    is_alert: bool = False  # recognised as a transaction alert (a suggestion is ready)
    accounts: list[InboxAccount] = []  # recorded in / read from it (a card bill has two)
    unmatched_last4: str | None = None  # an alert naming an account that isn't (or isn't only) one of yours


class AlertSuggestionOut(BaseModel):
    """Pre-fill for the transaction form, read from a transaction alert email."""

    type: str  # withdrawal | deposit
    amount: int | None  # paise; None for a foreign payment whose rupee amount isn't in the alert
    date: Date
    merchant: str | None
    via: str | None = None  # "UPI App", when the message says what it was paid from
    account_last4: str | None
    account_id: int | None  # your bank/cash account whose number ends with account_last4
    foreign_currency: str | None = None  # "USD 5.00" in the alert
    foreign_amount: int | None = None  # in hundredths
    category_id: int | None = None  # from your rules
    payee: str | None = None  # the merchant, renamed by a rule
    rule: str | None = None  # the rule(s) that matched


class InboxDetail(InboxItem):
    body_text: str | None
    matched_query: str | None
    transactions: list[TransactionOut] = []
    suggestion: AlertSuggestionOut | None = None
    # not linked to this item, but the same amount and direction within 2 days (e.g. from a statement)
    looks_recorded: list[TransactionOut] = []


class InboxPage(BaseModel):
    items: list[InboxItem]
    total: int
    counts: dict[str, int]
    accounts: list[InboxAccount] = []  # for the account filter: with the other filters applied
    no_account: int = 0  # items no account was found for


class InboxStatusIn(BaseModel):
    status: str = Field(pattern="^(new|ignored)$")


class GmailAutoIn(BaseModel):
    on: bool = False
    every: Literal[5, 15, 30] = 5  # minutes
    alerts: bool = True
    statements: bool = False
    providers: list[str] = []  # bank / card ids, used when all_providers is off
    all_providers: bool | None = None  # every bank and card; left out = providers empty
    custom: list[str] = Field(default=[], max_length=20)  # your own Gmail searches, without dates

    @field_validator("custom")
    @classmethod
    def _custom(cls, v: list[str]) -> list[str]:
        out: list[str] = []
        for line in v:
            line = " ".join(line.split())
            if not line or line in out:
                continue
            out.append(line[:300])
        return out


class GmailAutoOut(GmailAutoIn):
    connected: bool  # at least one Gmail account connected
    last_check_at: datetime | None = None
    last_new: int = 0
    last_error: str | None = None
    next_check_at: datetime | None = None
