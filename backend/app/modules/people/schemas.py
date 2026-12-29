from datetime import date as Date
from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from ..investments.schemas import InvestmentOut
from ..transactions.schemas import TransactionOut

Person = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Amount = Annotated[int, Field(gt=0, le=10**13)]  # paise


class KeptIn(BaseModel):
    person: Person
    amount: Amount
    date: Date
    bank_id: int | None = None  # it came in now, into this account; None = it's in your balance already
    return_by: Date | None = None
    notes: str | None = Field(default=None, max_length=2000)


class KeptPatch(BaseModel):
    person: Person | None = None
    return_by: Date | None = None
    notes: str | None = Field(default=None, max_length=2000)
    opening: int | None = Field(default=None, ge=0, le=10**13)


class KeptMoveIn(BaseModel):
    direction: Literal["in", "out"]  # in = they gave you more, out = you gave some back
    amount: Amount
    date: Date
    bank_id: int
    description: str | None = Field(default=None, max_length=200)


class KeptOut(BaseModel):
    id: int  # account id
    name: str
    person: str
    keeping: int  # still with you; below zero = you gave back more than you got
    received: int  # all of it, `opening` included
    given_back: int
    opening: int  # was in your balance before it was tracked
    since: Date | None
    return_by: Date | None
    overdue: bool
    notes: str | None


class KeptDetail(KeptOut):
    moves: list[TransactionOut]


class KeptLinkable(BaseModel):
    transaction_id: int
    date: Date
    amount: int
    direction: Literal["in", "out"]
    description: str
    account: str
    category: str | None
    named: bool  # the payment names the person


class KeptLinkIn(BaseModel):
    ids: list[int] = Field(min_length=1, max_length=100)
    lower_opening: bool = False  # these were part of what was in your balance already


class PeopleOut(BaseModel):
    lent: list[InvestmentOut]
    kept: list[KeptOut]
    to_come_back: int  # lent, not back yet
    keeping: int
