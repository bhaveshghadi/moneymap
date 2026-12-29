"""Imports every feature's models so they register on Base.metadata
(used by Alembic and the tests). Add each new feature module here."""

from .modules.accounts.models import BALANCE_TYPES, Account, AccountType  # noqa: F401
from .modules.auth.models import Setting, User  # noqa: F401
from .modules.bills.models import Bill, BillRepeat  # noqa: F401
from .modules.budgets.models import Budget, BudgetCategory, BudgetLimit, BudgetMode  # noqa: F401
from .modules.cards.models import CardCycleRule, CardEmi, CreditCard  # noqa: F401
from .modules.categories.models import Category, Tag  # noqa: F401
from .modules.emergency.models import EmergencyFund  # noqa: F401
from .modules.gmail.models import (  # noqa: F401
    GmailAccount,
    GmailAttachment,
    GmailMailbox,
    GmailMessage,
    GmailRun,
)
from .modules.groceries.models import GroceryGroup, GroceryItem, GroceryLine, GroceryMonthLine  # noqa: F401
from .modules.investments.models import (  # noqa: F401
    BondPayout,
    CasFund,
    CasImport,
    CasRow,
    Fund,
    FundTxn,
    Investment,
    LentExtra,
    PropertyCost,
    PropertyDeal,
    PropertyInstalment,
)
from .modules.loans.models import Loan, LoanEvent  # noqa: F401
from .modules.overview.models import NetWorthDay  # noqa: F401
from .modules.people.models import KeptMoney  # noqa: F401
from .modules.piggybanks.models import PiggyBank, PiggyEvent  # noqa: F401
from .modules.rules.models import Rule  # noqa: F401
from .modules.statements.models import StatementImport, StatementRow  # noqa: F401
from .modules.transactions.models import Transaction, TransactionType, transaction_tag  # noqa: F401
