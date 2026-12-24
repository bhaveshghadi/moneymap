"""Category suggestions: your rules, then how you categorised similar transactions before,
then common Indian merchants. Suggests only; nothing is saved here."""

import re
from dataclasses import dataclass
from datetime import date

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, aliased

from ..accounts.models import Account
from ..transactions.models import Transaction, TransactionType
from .models import Category

# Words that say nothing about what was bought: company forms, places, payment words.
STOP = frozenset(
    """
    pvt private ltd limited llp inc corp co company india indian the and for from with via towards
    technologies technology tech services service solutions internet payment payments pay paid
    app gpay phonepe bhim upi neft imps rtgs ach nach ecs txn transaction transactions ref no card credit debit debited
    credited bank account acct your has been was info purchase spent used sent received transfer trf
    com www http https inr usd online store stores retail commerc commerce international internation
    intl mumbai bangalore bengaluru banglore delhi new noida gurgaon gurugram pune chennai hyderabad
    kolkata thane navi ahmedabad brooklyn york mrs dear customer thank you rs dr cr amount
    alert alerts sms dispute call block blockupi not avl avbl bal balance limit date available total greetings
    icici hdfc sbi axis kotak bandhan saraswat idfc indusind rbl federal canara baroda pnb
    """.split()
)

# Common merchants -> starter category names, best first. Only categories you still have are offered.
COMMON: list[tuple[str, str, tuple[str, ...]]] = [
    # (type, pattern, categories)
    ("withdrawal", r"instamart|zepto|blinkit|grofers|bigbasket|dunzo|swiggy\s*genie", ("Quick Commerce", "Groceries")),
    ("withdrawal", r"swiggy|zomato|eatsure|faasos", ("Food Delivery", "Dining")),
    ("withdrawal", r"domino|jubilant|pizza|mcdonald|\bkfc\b|burger|starbucks|cafe|restaurant|haldiram", ("Dining",)),
    (
        "withdrawal",
        r"dmart|avenue\s*supermarts|reliance\s*fresh|smart\s*bazaar" r"|grocery|supermarket|kirana|nature.?s\s*basket",
        ("Groceries",),
    ),
    ("withdrawal", r"\buber\b|\bola\b|olacabs|rapido|blusmart|\bmeru\b|taxi", ("Cabs", "Transport")),
    (
        "withdrawal",
        r"\birctc\b|indigo|interglobe|air\s*india|vistara|akasa" r"|spicejet|makemytrip|goibibo|cleartrip|redbus|ixigo",
        ("Travel",),
    ),
    ("withdrawal", r"\boyo\b|airbnb|booking\.com", ("Hotels", "Travel")),
    (
        "withdrawal",
        r"petrol|\bfuel\b|hpcl|bpcl" r"|iocl|indian\s*oil|bharat\s*petroleum|hindustan\s*petroleum",
        ("Fuel", "Transport"),
    ),
    ("withdrawal", r"pharma|chemist|medical|apollo|netmeds|pharmeasy|\b1mg\b|medplus", ("Pharmacy", "Health")),
    ("withdrawal", r"hospital|clinic|diagnostic|patholog|dental|doctor", ("Health",)),
    (
        "withdrawal",
        r"electricity|mseb|mahavitaran|bescom" r"|tata\s*power|adani\s*electric|torrent\s*power|best\s*undertaking",
        ("Electricity", "Utilities"),
    ),
    ("withdrawal", r"airtel|\bjio\b|vodafone|\bbsnl\b|fibernet|hathway|broadband|recharge", ("Mobile & Internet",)),
    ("withdrawal", r"mahanagar\s*gas|indraprastha\s*gas|\blpg\b|indane|bharat\s*gas|hp\s*gas", ("Gas", "Utilities")),
    (
        "withdrawal",
        r"netflix|spotify|prime\s*video|hotstar|youtube|apple\.com"
        r"|google\s*play|openai|chatgpt|hugging\s*face|github|subscription",
        ("Subscriptions",),
    ),
    ("withdrawal", r"bookmyshow|\bpvr\b|\binox\b|cinema", ("Entertainment",)),
    (
        "withdrawal",
        r"myntra|\bajio\b|fashnear|meesho" r"|westside|pantaloons|max\s*fashion|\bzara\b|h\s*&\s*m\b",
        ("Clothing", "Shopping"),
    ),
    ("withdrawal", r"croma|reliance\s*digital|vijay\s*sales|apple\s*store", ("Electronics", "Shopping")),
    ("withdrawal", r"amazon|flipkart|nykaa|tata\s*cliq|snapdeal|life\s*style|shoppers\s*stop", ("Shopping",)),
    ("withdrawal", r"\bgym\b|cult\.?fit|fitness", ("Fitness",)),
    ("withdrawal", r"salon|\bspa\b|urban\s*company|parlour", ("Personal Care",)),
    ("withdrawal", r"\blic\b|insurance|policybazaar|ergo|lombard|star\s*health", ("Insurance",)),
    ("withdrawal", r"school|college|university|tuition|academy", ("Education & Fees",)),
    ("withdrawal", r"nobroker|\brent\b", ("Rent", "Housing")),
    ("withdrawal", r"maintenance|society", ("Society Maintenance", "Housing")),
    ("withdrawal", r"income\s*tax|tin\s*nsdl|\btds\b|gst\s*payment|property\s*tax", ("Taxes",)),
    ("withdrawal", r"mutual\s*fund|\bsip\b|zerodha|groww|kuvera|coin\s*by", ("Investment",)),
    ("deposit", r"salary|\bsal\b|payroll", ("Salary",)),
    ("deposit", r"interest|\bint\.?\s*(?:pd|cr|paid)", ("Interest",)),
    ("deposit", r"dividend|\bdiv\b", ("Dividend",)),
    ("deposit", r"cashback|cash\s*back", ("Cashback",)),
    ("deposit", r"refund|reversal|reversed", ("Refund",)),
]
_COMMON = [(t, re.compile(p, re.I), names) for t, p, names in COMMON]


@dataclass
class Suggestion:
    category_id: int
    name: str
    reason: str
    source: str  # rule | history | common


def words(text: str) -> list[str]:
    """The words worth matching on: no numbers, codes, places or company forms."""
    out: list[str] = []
    for w in re.findall(r"[a-z0-9&]+", (text or "").lower()):
        if len(w) < 3 or any(ch.isdigit() for ch in w) or w in STOP or w in out:
            continue
        out.append(w)
    return out[:8]


def _wanted(type_: str) -> str:
    return "income" if type_ == "deposit" else "expense"


def _from_history(db: Session, text: str, type_: str, today: date) -> tuple[list[Suggestion], list[Suggestion]]:
    """Past transactions sharing words with this one; the categories they got, recent ones counting more.
    Returns (strong, weak): weak = fewer than 3 transactions behind it and none with exactly your words
    (two "Amazon Paylater" EMIs say little about "Amazon Pay Grocery"); common merchants go before those."""
    mine = words(text)
    if not mine:
        return [], []
    ttype = TransactionType.deposit if type_ == "deposit" else TransactionType.withdrawal
    other = aliased(Account)
    side = Transaction.source_id if ttype == TransactionType.deposit else Transaction.destination_id
    cat_names = {c.lower() for c in db.scalars(select(Category.name))} | {"spending", "income"}
    likes = []
    for w in mine:
        likes += [func.lower(Transaction.description).contains(w), func.lower(other.name).contains(w)]
    rows = db.execute(
        select(Transaction.category_id, Transaction.date, Transaction.description, other.name)
        .join(other, other.id == side)
        .join(Category, Category.id == Transaction.category_id)
        .where(Transaction.type == ttype, Category.kind == _wanted(type_), or_(*likes))
        .order_by(Transaction.date.desc(), Transaction.id.desc())
        .limit(400)
    ).all()
    score: dict[int, float] = {}
    count: dict[int, int] = {}
    fit: dict[int, float] = {}  # best share of words in common with one past transaction
    hits: dict[int, dict[str, int]] = {}  # category -> word -> transactions
    per_word: dict[str, int] = {}
    for cid, d, desc, payee in rows:
        theirs = set(words(desc)) | (set() if (payee or "").lower() in cat_names else set(words(payee)))
        shared = [w for w in mine if w in theirs]
        if not shared:
            continue
        age = max((today - d).days, 0)
        score[cid] = score.get(cid, 0) + len(shared) ** 2 / (1 + age / 180)
        count[cid] = count.get(cid, 0) + 1
        fit[cid] = max(fit.get(cid, 0), len(shared) / len(set(mine) | theirs))
        for w in shared:
            hits.setdefault(cid, {})[w] = hits.get(cid, {}).get(w, 0) + 1
            per_word[w] = per_word.get(w, 0) + 1
    strong: list[Suggestion] = []
    weak: list[Suggestion] = []
    for cid in sorted(score, key=lambda c: -score[c]):
        # the most telling word: the share of its transactions in this category, then how many
        word, n = max(hits[cid].items(), key=lambda kv: (kv[1] / per_word[kv[0]], kv[1], -mine.index(kv[0])))
        total = per_word[word]
        cat = db.get(Category, cid)
        reason = (
            f"Like your past “{word.title()}” transaction"
            if total == 1
            else f"{n} of your {total} past “{word.title()}” transactions"
        )
        is_weak = count[cid] < 3 and fit[cid] < 1
        (weak if is_weak else strong).append(Suggestion(cid, cat.name, reason, "history"))
    return strong, weak


def _from_common(db: Session, text: str, type_: str) -> list[Suggestion]:
    cats = {c.name.lower(): c for c in db.scalars(select(Category).where(Category.kind == _wanted(type_)))}
    out = []
    for t, rx, names in _COMMON:
        if t != type_ or not (m := rx.search(text or "")):
            continue
        for name in names:
            if (c := cats.get(name.lower())) is not None:
                out.append(Suggestion(c.id, c.name, f"Usual for {m.group(0).strip().title()}", "common"))
    return out


def suggest(
    db: Session,
    text: str,
    type_: str,
    amount: int = 0,
    account_id: int | None = None,
    limit: int = 3,
    rules: bool = True,
    today: date | None = None,
) -> list[Suggestion]:
    """Up to `limit` categories for a withdrawal / deposit described by `text`, best first."""
    if type_ not in ("withdrawal", "deposit") or not (text or "").strip():
        return []
    found: list[Suggestion] = []
    if rules:
        from ..rules.engine import Probe, active_rules, plan_for

        plan = plan_for(
            Probe(
                type=type_,
                amount=amount,
                description=text,
                payee=text,
                account_ids={account_id} if account_id else set(),
            ),
            active_rules(db),
        )
        cat = db.get(Category, plan.category_id) if plan.category_id else None
        if cat is not None and cat.kind == _wanted(type_):
            found.append(Suggestion(cat.id, cat.name, f"Rule: {plan.title}", "rule"))
    strong, weak = _from_history(db, text, type_, today or date.today())
    found += strong + _from_common(db, text, type_) + weak
    out: list[Suggestion] = []
    for s in found:
        if all(o.category_id != s.category_id for o in out):
            out.append(s)
    return out[:limit]
