"""Foreign currency: alerts read "USD 5.00" (never the credit limit), transactions keep what was paid in
that currency next to the rupees, card statements fill it in. Made-up alerts and statements."""

from datetime import datetime

from app.core.fx import find_foreign
from app.modules.gmail.alerts import parse_alert

from .helpers import spend
from .test_f17_card_statements import CARD_LINES, _bank, _card
from .test_statement_import import add_email

WHEN = datetime(2026, 11, 23, 12, 40)
ICICI_USD = (
    "Dear Customer, Your ICICI Bank Credit Card XX3003 has been used for a transaction of USD 5.00 on "
    "Nov 23, 2026 at 12:36:34. Info: HUGGING FACE INC. The Available Credit Limit on your card is "
    "INR 1,84,610.43 and Total Credit Limit is INR 3,00,000.00."
)


def test_finding_foreign_amounts():
    assert find_foreign("transaction of USD 5.00 on")[:2] == ("USD", 500)
    assert find_foreign("NETFLIX.COM 12.99 EUR 1,234.00")[:2] == ("EUR", 1299)
    assert find_foreign("paid $1,250.5 at")[:2] == ("USD", 125050)
    assert find_foreign("£20 at Tesco")[:2] == ("GBP", 2000)
    assert find_foreign("INR 450.00 debited") is None
    assert find_foreign("BUSD 5") is None and find_foreign("Rs 100 USDT") is None


def test_alert_in_dollars_never_takes_the_credit_limit():
    s = parse_alert("Transaction alert for your ICICI Bank Credit Card", ICICI_USD, WHEN)
    assert (s.type, s.amount, s.foreign_currency, s.foreign_amount) == ("withdrawal", None, "USD", 500)
    assert (s.merchant, s.account_last4, s.date.isoformat()) == ("Hugging Face Inc", "3003", "2026-11-23")


def test_rupees_printed_next_to_the_foreign_amount_are_used():
    for text in ("USD 12.99 (INR 1,101.25) spent on card XX5678 at NETFLIX on 2026-11-12.",
                 "INR 1,101.25 (USD 12.99) spent on card XX5678 at NETFLIX on 2026-11-12."):
        s = parse_alert(None, text, WHEN)
        assert (s.amount, s.foreign_currency, s.foreign_amount) == (110_125, "USD", 1299)


def test_balances_and_limits_are_not_the_payment():
    s = parse_alert(None, "Avl Bal: Rs 12,000.00. Rs 450 debited from A/c XX1234 on 12-11-26 to Swiggy.", WHEN)
    assert (s.amount, s.foreign_currency) == (45_000, None)
    s = parse_alert(None, "Rs.450.00 debited from A/c XX1234 on 12-11-26. Avl Bal Rs 12,000.00", WHEN)
    assert s.amount == 45_000
    assert parse_alert(None, "Your Available Credit Limit is INR 50,000.00. Card XX1234 used.", WHEN) is None


def test_declined_payment_is_not_a_transaction():
    text = "As international online transactions are disabled, your transaction of USD 5.00 using your Card XX3003 has been declined."
    assert parse_alert(None, text, WHEN) is None


def test_transaction_keeps_the_foreign_amount(client, bank):
    t = spend(client, bank, 43_210, payee="Hugging Face", foreign_currency="usd", foreign_amount=500)
    assert (t["amount"], t["foreign_currency"], t["foreign_amount"]) == (43_210, "USD", 500)
    body = {"type": "withdrawal", "date": t["date"], "amount": 43_500, "description": "Lunch", "source_id": bank["id"]}
    # an edit that leaves it out keeps it; null clears it
    assert client.put(f"/api/transactions/{t['id']}", json=body).json()["foreign_amount"] == 500
    r = client.put(f"/api/transactions/{t['id']}", json={**body, "foreign_currency": None, "foreign_amount": None}).json()
    assert (r["foreign_currency"], r["foreign_amount"]) == (None, None)
    assert client.put(f"/api/transactions/{t['id']}", json={**body, "foreign_currency": "US$"}).status_code == 422
    # half of it (a currency without an amount) isn't kept
    r = client.put(f"/api/transactions/{t['id']}", json={**body, "foreign_currency": "EUR"}).json()
    assert (r["foreign_currency"], r["foreign_amount"]) == (None, None)


def test_bulk_edit_keeps_the_foreign_amount(client, bank):
    t = spend(client, bank, 43_210, foreign_currency="USD", foreign_amount=500)
    cat = client.post("/api/categories", json={"name": "Software", "kind": "expense"}).json()["id"]
    assert client.post("/api/transactions/bulk", json={"ids": [t["id"]], "category_id": cat}).status_code == 200
    got = client.get(f"/api/transactions/{t['id']}").json()
    assert (got["category"]["id"], got["foreign_currency"], got["foreign_amount"]) == (cat, "USD", 500)


def test_card_statement_row_in_dollars(client):
    _bank(client)  # the bill was paid from it
    card = _card(client)
    lines = [*CARD_LINES, "18/10/2026 HUGGING FACE NEW YORK USD 5.00 432.10"]
    att = add_email(lines, mid="cardusd", sender="HDFC Bank <alerts@hdfcbank.net>")
    d = client.post("/api/statements", json={"attachment_id": att, "password": "test-pdf-pass"}).json()
    row = next(r for r in d["rows"] if r["description"].startswith("HUGGING"))
    assert row["amount"] == -43_210
    base = f"/api/statements/{d['id']}/rows"
    for r in d["rows"]:
        if r["kind"] == "expense" and not r["category_id"]:
            client.patch(f"{base}/{r['id']}", json={"leave_uncategorised": True})
    r = client.post(f"/api/statements/{d["id"]}/import")
    assert r.status_code == 200, r.text
    txns = client.get("/api/transactions", params={"account_id": card["id"]}).json()["items"]
    hf = next(t for t in txns if t["description"].startswith("HUGGING"))
    assert (hf["amount"], hf["foreign_currency"], hf["foreign_amount"]) == (43_210, "USD", 500)
    assert all(t["foreign_currency"] is None for t in txns if t is not hf)


def test_inbox_alert_in_dollars(client, bank):
    from .test_sms import _key, _send

    key = _key(client)
    assert _send(client, key, ICICI_USD, received_at="2026-11-23T12:37:00").json()["result"] == "new"
    item = client.get("/api/inbox", params={"source": "sms"}).json()["items"][0]
    s = client.get(f"/api/inbox/{item['id']}").json()
    sug = s["suggestion"]
    assert (sug["amount"], sug["foreign_currency"], sug["foreign_amount"]) == (None, "USD", 500)
    assert s["looks_recorded"] == []
    # recorded by hand with the rupees from the card statement: it now looks recorded
    spend(client, bank, 43_210, payee="Hugging Face", date="2026-11-24", foreign_currency="USD", foreign_amount=500)
    assert len(client.get(f"/api/inbox/{item['id']}").json()["looks_recorded"]) == 1
