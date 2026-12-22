from typing import Literal

from pydantic import BaseModel, Field, model_validator

RuleName = Literal["50_30_20", "60_20_20", "70_20_10", "80_20", "custom"]
Basis = Literal["actual", "avg3", "fixed", "fixed_plus"]
IncomeFrom = Literal["all", "chosen"]

# needs / wants / savings in %; None for needs and wants = one "spending" share (80/20: pay yourself first)
PRESETS: dict[str, tuple[int | None, int | None, int]] = {
    "50_30_20": (50, 30, 20),
    "60_20_20": (60, 20, 20),
    "70_20_10": (70, 20, 10),
    "80_20": (None, None, 20),
}


class SavingsSettings(BaseModel):
    rule: RuleName = "50_30_20"
    needs: int | None = Field(default=50, ge=0, le=100)
    wants: int | None = Field(default=30, ge=0, le=100)
    savings: int = Field(default=20, ge=0, le=100)
    # the income the shares are of: the month's own, the 3-month average, a typed take-home, or a typed salary
    # plus what came in from the chosen sources (dividends, capital gains …) in the month
    basis: Basis = "actual"
    fixed_income: int | None = Field(default=None, ge=0, le=10**13)  # paise a month
    # with actual / avg3: all money in, or only the chosen income categories; fixed_plus: the ones added on top
    income_from: IncomeFrom = "all"
    income_categories: list[int] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def _shares(self) -> "SavingsSettings":
        if self.rule != "custom":
            self.needs, self.wants, self.savings = PRESETS[self.rule]
        elif self.needs is None or self.wants is None or self.needs + self.wants + self.savings != 100:
            raise ValueError("Needs, wants and savings must add up to 100%.")
        if self.basis in ("fixed", "fixed_plus") and not self.fixed_income:
            raise ValueError("Enter your monthly take-home pay to use it as the income.")
        self.income_categories = sorted(set(self.income_categories))
        if self.basis == "fixed_plus" and not self.income_categories:
            raise ValueError("Tick the income to add on top of your salary, e.g. Dividend.")
        if self.basis in ("actual", "avg3") and self.income_from == "chosen" and not self.income_categories:
            raise ValueError("Tick at least one income source.")
        return self


class Share(BaseModel):
    amount: int  # paise in the period (a month, or the 3-month average)
    pct: float | None  # of the income used; None with no income
    target_pct: int | None  # None: not judged on its own (80/20)
    target: int | None  # paise
    diff: int | None  # amount − target: + over (needs / wants), − short (savings)


class Line(BaseModel):
    category_id: int | None
    name: str
    icon: str
    color: str
    amount: int
    before: int | None = None  # the average of the 3 months before (for "grew")
    kind: Literal["category", "investment", "goal", "bank"] = "category"
    ref_id: int | None = None  # the investment's account / the piggy bank


class IncomeLine(BaseModel):
    category_id: int | None
    name: str
    icon: str
    color: str
    amount: int  # in the period (per month for the 3-month average)
    before: int  # a month on average in the 3 months before the period
    counted: bool  # part of the income the shares are of


class SavingsSplit(BaseModel):
    to_investments: int  # moved into investments (transfers in − money taken out, + "Investment" expenses)
    to_goals: int  # set aside in piggy banks and the emergency fund
    left_in_bank: int  # the rest (negative: more spent than came in)


class Suggestion(BaseModel):
    kind: Literal[
        "no_income", "wants_over", "needs_over", "spending_over", "emi_high", "save_more", "emergency_first",
        "invest_extra", "uncategorised", "on_track",
    ]  # fmt: skip
    tone: Literal["warn", "info", "good"]
    title: str
    detail: str = ""
    amount: int | None = None
    items: list[Line] = []  # e.g. categories to trim, with `amount` = how much to cut


class SavingsPlanOut(BaseModel):
    settings: SavingsSettings
    period: str  # "YYYY-MM" or "avg3"
    period_label: str
    months: int  # 1, or 3 for the average
    period_start: str
    period_end: str  # first day after
    income: int  # money that came in during the period (per month)
    income_used: int  # the income the shares are of (per the basis)
    income_typed: int | None = None  # the typed take-home / salary inside income_used
    income_lines: list[IncomeLine] = []  # money in by income category
    needs: Share
    wants: Share
    spending: Share  # needs + wants together (what 80/20 judges)
    savings: Share
    savings_split: SavingsSplit
    needs_lines: list[Line]  # essential categories, loan EMIs
    wants_lines: list[Line]
    savings_lines: list[Line] = []  # each investment (+ "Investment" spending), piggy bank, left in the bank
    uncategorised: int  # in wants
    emi_monthly: int  # EMIs of active loans
    suggestions: list[Suggestion]


class BudgetProposal(BaseModel):
    category_id: int
    name: str
    icon: str
    color: str
    average: int  # per month over the last 3 complete months
    amount: int  # proposed monthly budget
    budget_name: str | None = None  # already counted by this budget (left out of the proposal)


class BudgetProposals(BaseModel):
    wants_target: int  # what the wants share allows a month
    total_average: int
    items: list[BudgetProposal]
    taken: list[BudgetProposal]  # categories already in a budget


class BudgetPick(BaseModel):
    category_id: int
    amount: int = Field(gt=0, le=10**13)
    name: str | None = Field(default=None, max_length=80)


class BudgetPicks(BaseModel):
    items: list[BudgetPick] = Field(min_length=1)
