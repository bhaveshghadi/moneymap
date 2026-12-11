"""Spend analysis on the Transactions page. Made-up data."""

from datetime import date, timedelta

from .helpers import cat_id, spend

TODAY = date.today()
START = TODAY.replace(day=1)


def _income(client, bank, amount, d, payer="Employer"):
    r = client.post("/api/transactions", json={"type": "deposit", "date": str(d), "amount": amount, "description": "Pay",
                                               "source_name": payer, "destination_id": bank["id"]})  # fmt: skip
    assert r.status_code == 201, r.text


def _get(client, **params):
    r = client.get("/api/transactions/analysis", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def test_totals_and_categories_for_a_period(client, bank):
    dining, rent = cat_id(client, "Dining"), cat_id(client, "Rent")
    _income(client, bank, 50_000_00, START)
    spend(client, bank, 1_000_00, payee="Zomato", category_id=dining, date=str(START))
    spend(client, bank, 3_000_00, payee="Zomato", category_id=dining, date=str(START))
    spend(client, bank, 20_000_00, payee="Landlord", category_id=rent, date=str(START))
    spend(client, bank, 500_00, payee="Somewhere", date=str(START))  # uncategorised
    spend(client, bank, 9_999_00, payee="Old", category_id=dining, date=str(START - timedelta(days=1)))  # before
    a = _get(client, date_from=str(START), date_to=str(TODAY))
    assert (a["date_from"], a["date_to"]) == (str(START), str(TODAY)) and not a["all_time"]
    assert a["totals"] == {"inflow": 50_000_00, "outflow": 24_500_00, "net": 25_500_00, "invested": 0}
    assert [c["name"] for c in a["categories"]] == ["Rent", "Dining", "Uncategorised"]
    din = a["categories"][1]
    assert din["amount"] == 4_000_00 and din["previous"] == 9_999_00 and round(din["pct"]) == 16
    assert a["essential"] == 20_000_00 and a["non_essential"] == 4_500_00  # Rent is essential
    assert [p["name"] for p in a["payees"]][:2] == ["Landlord", "Zomato"]
    assert a["payees"][1]["count"] == 2
    assert [t["amount"] for t in a["biggest"]] == [20_000_00, 3_000_00, 1_000_00]
    assert a["step"] == "day" and sum(p["outflow"] for p in a["trend"]) == 24_500_00


def test_no_dates_is_all_time_with_nothing_to_compare(client, bank):
    old = TODAY - timedelta(days=400)
    spend(client, bank, 700_00, date=str(old))
    spend(client, bank, 300_00, date=str(TODAY))
    a = _get(client)
    assert a["all_time"] and (a["date_from"], a["date_to"]) == (str(old), str(TODAY))
    assert a["totals"]["outflow"] == 1_000_00 and a["previous"]["outflow"] == 0
    assert a["step"] == "month"
    assert all(c["previous"] == 0 for c in a["categories"])


def test_previous_period_is_the_same_length_just_before(client, bank):
    d1, d2 = date(2026, 3, 1), date(2026, 3, 31)
    a = _get(client, date_from=str(d1), date_to=str(d2))
    assert (a["previous_from"], a["previous_to"]) == ("2026-01-29", "2026-02-28")
    assert a["step"] == "day"
    assert _get(client, date_from="2026-01-01", date_to="2026-03-31")["step"] == "week"
    assert _get(client, date_from="2025-04-01", date_to="2026-03-31")["step"] == "month"


def test_transfers_arent_spending_and_investments_are_counted(client, bank):
    card = client.post("/api/accounts", json={"name": "Wallet", "type": "cash", "opening_balance": 0}).json()
    client.post("/api/transactions", json={"type": "transfer", "date": str(START), "amount": 5_000_00,
                                           "description": "Top up", "source_id": bank["id"],
                                           "destination_id": card["id"]})  # fmt: skip
    fd = client.post("/api/investments", json={"kind": "other", "name": "Gold fund", "amount": 10_000_00,
                                               "start_date": str(START), "money": "bank",
                                               "pay_from_id": bank["id"]}).json()  # fmt: skip
    assert fd["id"]
    a = _get(client)
    assert a["totals"]["outflow"] == 0 and a["totals"]["invested"] == 10_000_00
    assert sum(p["invested"] for p in a["trend"]) == 10_000_00


def test_one_account_only(client, bank):
    other = client.post("/api/accounts", json={"name": "Other", "type": "asset", "opening_balance": 0}).json()
    spend(client, bank, 100_00, date=str(START))
    spend(client, other, 700_00, date=str(START))
    assert _get(client, account_id=bank["id"])["totals"]["outflow"] == 100_00
    assert _get(client)["totals"]["outflow"] == 800_00


def test_stand_in_payees_are_not_listed(client, bank):
    client.post("/api/transactions", json={"type": "withdrawal", "date": str(START), "amount": 100,
                                           "description": "x", "source_id": bank["id"],
                                           "category_id": cat_id(client, "Groceries")})  # fmt: skip
    assert _get(client)["payees"] == []


def test_invested_filter_lists_only_money_into_investments(client, bank):
    fd = {"kind": "fd", "institution": "SBI", "amount": 5_000_00, "rate": 7, "compounding": "quarterly",
          "start_date": str(TODAY), "maturity_date": str(TODAY + timedelta(days=365)), "money": "bank",
          "pay_from_id": bank["id"]}  # fmt: skip
    assert client.post("/api/investments", json=fd).status_code == 201
    other = client.post("/api/accounts", json={"name": "Savings 2", "type": "asset", "opening_balance": 0}).json()
    r = client.post("/api/transactions", json={"type": "transfer", "date": str(TODAY), "amount": 2_000_00,
                                               "description": "Move", "source_id": bank["id"],
                                               "destination_id": other["id"]})  # fmt: skip
    assert r.status_code == 201, r.text
    listed = client.get("/api/transactions", params={"invested": True}).json()
    assert [t["amount"] for t in listed["items"]] == [5_000_00]
    assert _get(client, date_from=str(START), date_to=str(TODAY))["totals"]["invested"] == 5_000_00
