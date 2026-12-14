"""Foreign currency amounts printed in alerts and statements ("USD 5.00", "5.00 USD", "$5.00").

MoneyMap keeps money in rupees; a foreign amount is extra information on a transaction
(what you paid in that currency), stored in hundredths like paise.
"""

import re

# ISO codes you're likely to meet on an Indian card; the form offers these.
CURRENCIES = (
    "USD", "EUR", "GBP", "AED", "SGD", "THB", "JPY", "AUD", "CAD", "CHF", "MYR", "HKD", "NZD", "SAR",
    "QAR", "OMR", "KWD", "BHD", "LKR", "NPR", "CNY", "KRW", "IDR", "VND", "ZAR", "SEK", "NOK", "DKK",
)  # fmt: skip
_CODES = "|".join(CURRENCIES)
_NUM = r"([0-9][0-9,]*(?:\.[0-9]{1,2})?)"
_SYMBOLS = {"$": "USD", "US$": "USD", "€": "EUR", "£": "GBP"}

_CODE_FIRST = re.compile(rf"(?<![A-Za-z])({_CODES})\.?\s*{_NUM}", re.I)
_CODE_AFTER = re.compile(rf"(?<![0-9.,]){_NUM}\s*({_CODES})(?![A-Za-z])", re.I)
_SYMBOL = re.compile(rf"(US\$|\$|€|£)\s*{_NUM}")


def _minor(raw: str) -> int | None:
    try:
        v = round(float(raw.replace(",", "")) * 100)
    except ValueError:
        return None
    return v if v > 0 else None


def find_foreign(text: str) -> tuple[str, int, int, int] | None:
    """The first foreign amount in `text`: (currency, amount in hundredths, start, end), or None."""
    best: tuple[str, int, int, int] | None = None
    for rx, code_group, num_group in ((_CODE_FIRST, 1, 2), (_CODE_AFTER, 2, 1), (_SYMBOL, 1, 2)):
        m = rx.search(text)
        if not m:
            continue
        amount = _minor(m[num_group])
        if amount is None:
            continue
        code = m[code_group]
        code = _SYMBOLS.get(code, code).upper()
        if best is None or m.start() < best[2]:
            best = (code, amount, m.start(), m.end())
    return best
