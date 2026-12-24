"""Read Indian bank / card transaction alert emails into a transaction suggestion.

Typical alerts:
  "Rs.450.00 has been debited from account **1234 to VPA swiggy@icici on 12-11-26."
  "INR 1,299.00 spent on HDFC Bank Card XX5678 at AMAZON PAY on 2026-11-12 10:41:02."
  "Your A/c XX1234 is credited with INR 80,000.00 on 01-Nov-26 by NEFT from ACME CORP."

Best effort: wording differs per bank, so the result is only a pre-fill that you
check before saving. Returns None when no amount or direction can be found.
"""

import re
from dataclasses import dataclass
from datetime import date, datetime

from ...core.fx import find_foreign

_AMOUNT = re.compile(r"(?:rs\.?|inr|₹)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)", re.I)
# "Available Credit Limit … is INR 1,84,610.43", "Avl Bal Rs 12,000": balances and limits, never the payment
_NOT_PAYMENT = re.compile(
    r"\b(limit|bal|balance|avl|avbl|available|outstanding|total\s+due|min(?:imum)?\s+due)\b", re.I
)
# "your transaction … has been declined": no money moved
_DECLINED = re.compile(r"\b(declined|failed|unsuccessful|not\s+successful|could\s+not\s+be\s+processed)\b", re.I)
_DEBIT = re.compile(r"\b(debited|spent|withdrawn|paid|purchase|sent|deducted|used\s+for)\b", re.I)
_CREDIT = re.compile(r"\b(credited|received|deposited|refund(?:ed)?|reversed|cashback)\b", re.I)
_LAST4 = re.compile(
    r"(?:a/c|acct|account|card|ac)\s*(?:no\.?|number|ending(?:\s+with)?|ending\s+in)?\s*[:.]?\s*"
    # 4 digits; 3 only after a mask ("A/c XX123" in SMS); "4315 XXXX XXXX 3003": the last ones
    r"(?:[0-9]{4,6}\s*(?:[x*]+\s*)+([0-9]{3,4})|(?:[x*]+\s*)+([0-9]{3,4})|([0-9]{4}))\b",
    re.I,
)
_VPA = re.compile(r"\bvpa\s+([a-z0-9._-]+)@[a-z0-9.-]+", re.I)
_MERCHANT = re.compile(
    r"\b(?:at|to|towards|for|by|from|info:?)\s+"
    r"([A-Za-z0-9](?:[A-Za-z0-9&'_/*-]|\.(?=[A-Za-z0-9]))*(?:\s+(?:[A-Za-z0-9&'_/*-]|\.(?=[A-Za-z0-9]))+){0,4}?)"
    r"(?=\s+(?:on|via|ref|refno|upi|avl|avbl|at|is|for|using|with|from\s+(?:a/c|acct|account|card))\b|\s+-|[.,;]|\s*$)",
    re.I,
)
# SMS wordings the one above misses (tried first):
_NAME = r"([A-Za-z](?:[A-Za-z0-9&'_*-]|\.(?=[A-Za-z0-9]))*(?:\s+(?:[A-Za-z0-9&'_*-]|\.(?=[A-Za-z0-9]))+){0,4}?)"
# ICICI: "… for payment to RAVI KUMAR S from UPI App. UPI Ref. No.: …": the whole name, and the app when it's there
_PAID_TO = re.compile(
    r"\bpayment\s+to\s+(?!(?:your|the|a|an)\b)([A-Za-z0-9](?:[^.,;]|\.(?=[A-Za-z0-9])){0,79}?)"
    r"(?:\s+from\s+((?:[A-Za-z]+\s+){0,3}?app|google\s+pay|gpay|phonepe|bhim|paytm)\b"
    r"|(?=\s+(?:from|on|via|using|ref|refno|upi|avl|avbl)\b|[.,;]|\s*$))",
    re.I,
)
_SMS_MERCHANT = [
    # ICICI: "Acct XX123 debited for Rs 250.00 on 13-Dec-26; SWIGGY credited. UPI:…"
    re.compile(r";\s*" + _NAME + r"\s+credited\b", re.I),
    # Axis and others: "UPI/P2M/123456789/ZOMATO LTD Not you?"
    re.compile(r"\bUPI/(?:P2[MA]|DR|CR)/\d+/" + _NAME + r"(?=/|\s+not\s+you|\s+-|[.,;?]|\s*$)", re.I),
    # cards: "spent using … Card XX3003 on 13-Dec-26 on AMAZON PAY IN. Avl Limit …"
    re.compile(
        r"\b\d{1,2}[-/](?:[A-Za-z]{3}|\d{1,2})[-/]\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?)?\s+(?:on|at)\s+"
        + _NAME
        + r"(?=\s+(?:avl|avbl|ref|upi)\b|[.,;]|\s*$)",
        re.I,
    ),
]
# "We have received payment of INR … on your … Credit Card": a bill payment, no merchant
_CARD_PAID = re.compile(r"\breceived\s+(?:a\s+|your\s+)?payment\b.{0,80}?\bcredit\s+card\b", re.I)
# SBI writes no currency: "A/C X1234 debited by 250.0 on date 13Dec26 trf to SWIGGY Refno …"
_BARE_AMOUNT = re.compile(r"\b(?:debited|credited)\s+(?:by|with|for)\s+([0-9][0-9,]*(?:\.[0-9]{1,2})?)\b", re.I)
# "from A/c XX4321", "to your Card ending 9876": your own account, not who was paid
_OWN_ACCOUNT = re.compile(r"^(?:your\s+)?(?:a/c|acct|account|card|ac)\b.*\d", re.I)
_NOT_MERCHANT = re.compile(r"^(?:your|you|a/c|account|card|rs|inr|the|us|bank|customer|xx\d*|\*+\d*)$", re.I)

_MONTHS = {
    m: i
    for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)
}
_DATE_PATTERNS = [
    (re.compile(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b"), "ymd"),
    (re.compile(r"\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})\b"), "dmy"),
    (re.compile(r"\b(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s,]+(\d{2,4})\b"), "dMy"),
    (re.compile(r"\b([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b"), "Mdy"),
]
# Payment rails written before the name: "NEFT from ACME CORP" -> "ACME CORP"
_RAIL = re.compile(r"^(?:neft|imps|rtgs|upi|ach|nach|ecs)\b[\s/-]*(?:(?:from|to|by|cr|dr)\b\s*)?", re.I)


@dataclass
class AlertSuggestion:
    type: str  # withdrawal | deposit
    amount: int | None  # paise; None for a foreign payment whose rupee amount isn't in the alert
    date: date
    merchant: str | None
    account_last4: str | None
    via: str | None = None  # "UPI App": what it was paid from, when the message says so
    foreign_currency: str | None = None  # "USD 5.00" in the alert: the currency …
    foreign_amount: int | None = None  # … and the amount in hundredths


def _payment_amounts(text: str):
    """Rupee amounts in the text that aren't a balance or limit (the words just before them say so)."""
    for m in _AMOUNT.finditer(text):
        before = text[max(0, m.start() - 45) : m.start()]
        before = re.split(r"[.|;]\s|\|", before)[-1]  # only this sentence
        if not _NOT_PAYMENT.search(before):
            yield m


def _to_paise(raw: str) -> int | None:
    try:
        return round(float(raw.replace(",", "")) * 100)
    except ValueError:
        return None


def _year(y: str) -> int:
    n = int(y)
    return n + 2000 if n < 100 else n


def _find_date(text: str) -> date | None:
    for rx, kind in _DATE_PATTERNS:
        for m in rx.finditer(text):
            try:
                if kind == "ymd":
                    return date(int(m[1]), int(m[2]), int(m[3]))
                if kind == "dmy":
                    return date(_year(m[3]), int(m[2]), int(m[1]))
                if kind == "Mdy":
                    mon = _MONTHS.get(m[1][:3].lower())
                    if mon:
                        return date(int(m[3]), mon, int(m[2]))
                    continue
                mon = _MONTHS.get(m[2][:3].lower())
                if mon:
                    return date(_year(m[3]), mon, int(m[1]))
            except ValueError:
                continue
    return None


def _clean_merchant(raw: str) -> str | None:
    name = re.sub(r"\s+", " ", raw).strip(" .,-*/")
    name = _RAIL.sub("", name).strip(" .,-*/")
    name = re.sub(r"^\d{6,}[-/\s]+", "", name)  # the UPI reference before the name
    if not name or _NOT_MERCHANT.match(name) or _OWN_ACCOUNT.match(name) or re.fullmatch(r"[0-9 ./-]+", name):
        return None
    if (name.isupper() or name.islower()) and len(name) > 3:
        name = name.title()
    return name[:80]


def _flat(subject: str | None, body: str | None) -> str:
    return re.sub(r"\s+", " ", " ".join(filter(None, [subject, body]))[:4000])


def find_last4(subject: str | None, body: str | None) -> str | None:
    """The last 3-4 digits of the account or card a message names ("A/c XX123")."""
    m = _LAST4.search(_flat(subject, body))
    return (m[1] or m[2] or m[3]) if m else None


def parse_alert(subject: str | None, body: str | None, sent_at: datetime | None) -> AlertSuggestion | None:
    """A suggestion from an alert email, or None when it doesn't look like one."""
    text = _flat(subject, body)
    if _DECLINED.search(text):
        return None
    inr = next(_payment_amounts(text), None) or _BARE_AMOUNT.search(text)
    foreign = find_foreign(text)
    # "USD 5.00 (INR 432.10)" / "INR 432.10 (USD 5.00)": both printed together
    together = bool(inr and foreign and (0 <= inr.start() - foreign[3] <= 40 or 0 <= foreign[2] - inr.end() <= 40))
    if foreign and inr and not together and inr.start() < foreign[2]:
        foreign = None  # a rupee payment; the foreign figure further on is something else
    if foreign:
        amount = _to_paise(inr[1]) if together and inr else None  # else: you add the rupees later
        start = min(foreign[2], inr.start()) if together and inr else foreign[2]
    else:
        if not inr:
            return None
        amount = _to_paise(inr[1])
        if not amount or amount <= 0:
            return None
        start = inr.start()
    debit, credit = _DEBIT.search(text), _CREDIT.search(text)
    if not debit and not credit:
        return None
    # The first direction word wins ("debited … refund" is a debit).
    kind = "withdrawal" if debit and (not credit or debit.start() < credit.start()) else "deposit"

    merchant = via = None
    vpa = None if _CARD_PAID.search(text) else _VPA.search(text)
    if vpa:
        merchant = _clean_merchant(vpa[1].replace(".", " ").replace("_", " "))
    paid_to = _PAID_TO.search(text)
    if paid_to:
        merchant = merchant or _clean_merchant(paid_to[1])
        via = paid_to[2]
    for rx in _SMS_MERCHANT if not merchant and not _CARD_PAID.search(text) else ():
        found = rx.search(text)
        merchant = _clean_merchant(found[1]) if found else None
        if merchant:
            break
    if not merchant and not _CARD_PAID.search(text):
        for m in _MERCHANT.finditer(text[start:]):
            merchant = _clean_merchant(m[1])
            if merchant:
                break
    when = _find_date(text) or (sent_at.date() if sent_at else date.today())
    return AlertSuggestion(
        type=kind,
        amount=amount,
        date=when,
        merchant=merchant,
        account_last4=find_last4(subject, body),
        via=via,
        foreign_currency=foreign[0] if foreign else None,
        foreign_amount=foreign[1] if foreign else None,
    )
