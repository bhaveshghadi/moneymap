"""Quantities in the API are plain numbers in the item's unit (1.5 = 1.5 kg); entry units g / ml / dozen
are converted. Prices are paise per 1 unit of the item (per kg, per litre, per pack, per piece)."""

from datetime import date as Date

from pydantic import BaseModel, Field, field_validator

from .models import UNITS

ENTRY_UNITS = ("kg", "g", "l", "ml", "pack", "piece", "dozen")


def _name(v: str | None) -> str | None:
    if v is None:
        return None
    v = " ".join(v.split())
    if not v:
        raise ValueError("Name is required")
    return v


class GroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    _n = field_validator("name")(_name)


class GroupOut(BaseModel):
    id: int
    name: str
    position: int
    item_count: int = 0


class ItemIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    group_id: int | None = None
    unit: str = Field(default="kg", pattern="^(" + "|".join(UNITS) + ")$")
    monthly_qty: float | None = Field(default=None, ge=0, le=100_000)  # None = not on the monthly list
    expected_price: int | None = Field(default=None, ge=0, le=10**10)  # paise per unit
    active: bool = True
    _n = field_validator("name")(_name)


class ItemOut(BaseModel):
    id: int
    name: str
    group_id: int | None
    group: str | None
    unit: str
    monthly_qty: float | None
    expected_price: int | None
    active: bool
    last_price: int | None = None  # paise per unit, your latest purchase
    last_bought: Date | None = None
    last_shop: str | None = None
    purchases: int = 0


class LineIn(BaseModel):
    """An item on a purchase: an item from your list (item_id) or a new one by name (made on save)."""

    item_id: int | None = None
    name: str | None = Field(default=None, max_length=80)
    group_id: int | None = None  # for a new item
    qty: float = Field(gt=0, le=100_000)
    unit: str = Field(pattern="^(" + "|".join(ENTRY_UNITS) + ")$")
    amount: int = Field(ge=0, le=10**12)  # paise for this line
    _n = field_validator("name")(_name)


class LinesIn(BaseModel):
    lines: list[LineIn] = Field(default_factory=list, max_length=200)


class PurchaseIn(BaseModel):
    """A purchase you haven't recorded yet (cash at the kirana, say): the payment and its items together."""

    date: Date
    account_id: int
    shop: str | None = Field(default=None, max_length=120)
    amount: int | None = Field(default=None, gt=0, le=10**12)  # paise; default = the lines added up
    category_id: int | None = None  # default: your Groceries category
    notes: str | None = None
    lines: list[LineIn] = Field(min_length=1, max_length=200)


class LineOut(BaseModel):
    id: int
    item_id: int
    name: str
    group: str | None
    unit: str
    qty: float
    amount: int
    unit_price: int  # paise per unit


class PurchaseOut(BaseModel):
    transaction_id: int
    date: Date
    payee: str | None  # the shop, when known
    account: str
    amount: int
    category: str | None
    description: str  # what the payment says, shown while adding its items
    notes: str | None
    tags: list[str]
    lines: list[LineOut]
    itemised: int  # the lines added up
    other: int  # amount − itemised: delivery, items not entered (negative: a discount)


class MonthLineIn(BaseModel):
    qty: float | None = Field(default=None, ge=0, le=100_000)  # None = the standing quantity
    done: bool = False


class MonthRow(BaseModel):
    item_id: int
    name: str
    group_id: int | None
    group: str | None
    unit: str
    standing: float | None  # on the standing list
    needed: float | None  # this month (None = not on the list this month)
    bought: float
    spent: int
    left: float
    price: int | None  # expected price, else your last price (paise per unit)
    estimate: int | None  # needed × price
    done: bool  # ticked, or bought at least what was needed
    ticked: bool
    one_off: bool  # only this month
    changed: bool  # this month's quantity differs from the standing one


class BudgetInfo(BaseModel):
    name: str
    limit: int | None
    spent: int


class PurchaseSummary(BaseModel):
    transaction_id: int
    date: Date
    payee: str | None
    amount: int
    itemised: int
    line_count: int


class MonthOut(BaseModel):
    month: str  # YYYY-MM
    rows: list[MonthRow]
    estimate: int  # the month's list at the expected prices
    grocery_spend: int  # grocery payments this month (Groceries / Quick Commerce, or with items)
    itemised: int  # of which entered item by item
    budget: BudgetInfo | None
    purchases: list[PurchaseSummary]


class TrendPoint(BaseModel):
    month: str
    spend: int
    itemised: int


class GroupSpend(BaseModel):
    group: str
    spent: int
    prev: int


class ItemSpend(BaseModel):
    item_id: int
    name: str
    group: str | None
    unit: str
    qty: float
    spent: int
    avg_price: int | None
    prev_qty: float
    prev_spent: int
    prev_avg_price: int | None


class ReportOut(BaseModel):
    month: str
    trend: list[TrendPoint]  # 6 months ending with this one
    spend: int
    prev_spend: int
    groups: list[GroupSpend]
    items: list[ItemSpend]


class PricePoint(BaseModel):
    date: Date
    unit_price: int
    qty: float
    shop: str | None


class ItemPrices(BaseModel):
    item_id: int
    name: str
    group: str | None
    unit: str
    points: list[PricePoint]  # oldest first, last 12 months
    latest: int
    before: int | None  # average price paid in the 90 days before the latest purchase
    change_pct: float | None  # latest vs before
