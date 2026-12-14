from datetime import date as Date

from pydantic import BaseModel, Field, field_validator

from ...core.schemas import ORM
from ..accounts.schemas import AccountRef
from ..categories.schemas import CategoryRef
from .models import TransactionType


class TransactionIn(BaseModel):
    type: TransactionType
    date: Date
    amount: int = Field(gt=0, le=10**13)  # paise; up to ₹10,000 crore
    description: str = Field(min_length=1, max_length=255)
    # Either an existing account id, or (for the expense/revenue side) a
    # payee name that is looked up or created.
    source_id: int | None = None
    source_name: str | None = Field(default=None, max_length=120)
    destination_id: int | None = None
    destination_name: str | None = Field(default=None, max_length=120)
    category_id: int | None = None
    budget_id: int | None = None  # expenses only; ignored for income and transfers
    bill_id: int | None = None  # expenses only
    # A new expense with no bill chosen is matched against the bills' words and
    # amount range unless this is false. Edits never auto-match.
    auto_match_bill: bool = True
    gmail_message_id: str | None = Field(default=None, max_length=64)  # Inbox email it's recorded from
    tags: list[str] = []
    notes: str | None = None
    counts_for: Date | None = None  # month reports count it in this month (any day of it); None = its own month
    # Paid in another currency (extra information; `amount` stays the rupees). Left out of an edit: kept.
    foreign_currency: str | None = Field(default=None, pattern=r"^[A-Za-z]{3}$")
    foreign_amount: int | None = Field(default=None, gt=0, le=10**13)  # hundredths, e.g. 500 = 5.00

    @field_validator("foreign_currency")
    @classmethod
    def _cur(cls, v: str | None) -> str | None:
        return v.upper() if v else None

    @field_validator("description")
    @classmethod
    def _desc(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Description is required")
        return v


class NamedRef(ORM):
    id: int
    name: str


class GmailRef(BaseModel):
    id: str
    subject: str | None
    from_addr: str | None


class TransactionOut(ORM):
    id: int
    type: str
    date: Date
    amount: int
    description: str
    source: AccountRef
    destination: AccountRef
    category: CategoryRef | None
    budget: NamedRef | None = None
    bill: NamedRef | None = None
    gmail: GmailRef | None = None
    tags: list[str]
    notes: str | None
    counts_for: Date | None = None  # first day of the month reports count it in, when not its own
    foreign_currency: str | None = None  # paid in another currency …
    foreign_amount: int | None = None  # … this much (hundredths)
    # Only when the list is for one bank / cash / card account:
    balance_after: int | None = None  # the account's balance after this transaction
    statement_balance: int | None = None  # what the bank's statement printed, when imported from one
    balance_ok: bool | None = None  # the statement's balance is one MoneyMap reached that day


class TransactionPage(BaseModel):
    items: list[TransactionOut]
    total: int
    sum_in: int  # income in the filtered set
    sum_out: int  # expenses in the filtered set


class BulkDeleteIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=1000)


class BulkDeleteOut(BaseModel):
    deleted: int


class BulkEditIn(BaseModel):
    """Only the fields sent are changed. category_id / budget_id null = clear it."""

    ids: list[int] = Field(min_length=1, max_length=1000)
    category_id: int | None = None
    budget_id: int | None = None
    add_tags: list[str] = []
    remove_tags: list[str] = []
    transfer_account_id: int | None = None  # make each one a transfer to / from this own account


class BulkSkip(BaseModel):
    id: int
    description: str
    reason: str


class BulkEditOut(BaseModel):
    changed: int
    skipped: list[BulkSkip]


class SimilarOut(BaseModel):
    payee: str | None  # None: no real payee to match on
    ids: list[int]  # others from that payee with a different category, newest first


class AnalysisTotals(BaseModel):
    inflow: int  # income
    outflow: int  # spending (expenses only; transfers aren't spending)
    net: int  # inflow - outflow
    invested: int  # moved into investment accounts


class AnalysisPoint(BaseModel):
    start: Date  # the day, week (Monday) or month this point covers
    inflow: int
    outflow: int
    invested: int


class AnalysisCategory(BaseModel):
    id: int | None  # None = uncategorised
    name: str
    icon: str
    color: str
    essential: bool
    amount: int
    pct: float  # of the period's spending
    previous: int  # the same category in the period before


class AnalysisPayee(BaseModel):
    account_id: int
    name: str
    amount: int
    count: int


class AnalysisUpcoming(BaseModel):
    kind: str  # bill | card | emi | investment
    name: str
    date: Date
    amount: int
    href: str


class Analysis(BaseModel):
    date_from: Date
    date_to: Date
    all_time: bool = False  # no dates chosen: first transaction to today, nothing to compare with
    previous_from: Date  # the same length of time just before
    previous_to: Date
    step: str  # day | week | month: what one trend point covers
    totals: AnalysisTotals
    previous: AnalysisTotals
    trend: list[AnalysisPoint]
    categories: list[AnalysisCategory]  # largest first
    essential: int
    non_essential: int
    payees: list[AnalysisPayee]  # top 5 real payees
    biggest: list[TransactionOut]  # the 3 largest expenses
    upcoming: list[AnalysisUpcoming]  # next 30 days, soonest first (up to 8)
