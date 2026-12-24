"""F5: Overview dashboard."""


def _acct(client, name, type_, opening=0, **extra):
    return client.post("/api/accounts", json={"name": name, "type": type_, "opening_balance": opening, **extra}).json()


def _cat(client, name):
    return next(c["id"] for c in client.get("/api/categories").json() if c["name"] == name)


def _txn(client, **body):
    r = client.post("/api/transactions", json={"description": "x", **body})
    assert r.status_code == 201, r.text
    return r.json()


def test_overview_empty(client):
    o = client.get("/api/overview?month=2026-11").json()
    assert o["month"] == "2026-11"
    assert (o["net_worth"], o["income"], o["spending"], o["transaction_count"]) == (0, 0, 0, 0)
    assert o["accounts"] == [] and o["by_category"] == [] and o["recent"] == []


def test_overview_totals_and_categories(client):
    bank = _acct(client, "Bank", "asset", 10_000_000)
    wallet = _acct(client, "Wallet", "cash", 50_000)
    gone = _acct(client, "Old bank", "asset", 999_00)
    client.patch(f"/api/accounts/{gone['id']}", json={"active": False})
    food, rent = _cat(client, "Food Delivery"), _cat(client, "Rent")

    _txn(client, type="deposit", date="2026-11-01", amount=500_000, source_name="Employer", destination_id=bank["id"])
    _txn(client, type="withdrawal", date="2026-11-03", amount=30_000, source_id=bank["id"], destination_name="Landlord", category_id=rent)
    _txn(client, type="withdrawal", date="2026-11-05", amount=1_000, source_id=wallet["id"], destination_name="Swiggy", category_id=food)
    _txn(client, type="withdrawal", date="2026-11-06", amount=2_500, source_id=bank["id"], destination_name="Swiggy", category_id=food)
    _txn(client, type="withdrawal", date="2026-11-07", amount=700, source_id=bank["id"], destination_name="Shop")  # uncategorised
    _txn(client, type="withdrawal", date="2026-10-30", amount=9_999, source_id=bank["id"], destination_name="Shop", category_id=food)
    # transfers don't count as income or spending
    _txn(client, type="transfer", date="2026-11-08", amount=5_000, source_id=bank["id"], destination_id=wallet["id"])

    o = client.get("/api/overview?month=2026-11").json()
    assert (o["income"], o["spending"]) == (500_000, 30_000 + 1_000 + 2_500 + 700)
    assert [(c["name"], c["amount"]) for c in o["by_category"]] == [("Rent", 30_000), ("Food Delivery", 3_500), ("Uncategorised", 700)]
    assert o["by_category"][-1]["id"] is None
    # inactive accounts are left out of the balances
    assert {a["name"] for a in o["accounts"]} == {"Bank", "Wallet"}
    bank_now = 10_000_000 + 500_000 - 30_000 - 2_500 - 700 - 9_999 - 5_000
    wallet_now = 50_000 - 1_000 + 5_000
    assert o["net_worth"] == bank_now + wallet_now
    assert o["transaction_count"] == 7
    assert [t["date"] for t in o["recent"]][:2] == ["2026-11-08", "2026-11-07"]

    october = client.get("/api/overview?month=2026-10").json()
    assert (october["income"], october["spending"]) == (0, 9_999)
    assert october["net_worth"] == o["net_worth"]  # balances are "right now", not per month


def test_overview_rejects_bad_month(client):
    assert client.get("/api/overview?month=2026-13").status_code == 422
    assert client.get("/api/overview?month=nope").status_code == 422


def test_overview_six_months_and_spending_pace(client):
    bank = _acct(client, "Bank", "asset", 10_000_000)

    def spend(day, amount, **extra):
        _txn(client, type="withdrawal", date=day, amount=amount, source_id=bank["id"], destination_name="Shop", **extra)

    _txn(client, type="deposit", date="2026-06-10", amount=70_000, source_name="Employer", destination_id=bank["id"])
    spend("2026-05-31", 5)  # seven months back: not in the chart
    spend("2026-09-02", 100)
    spend("2026-10-01", 1_000)
    spend("2026-10-31", 500)
    spend("2026-11-01", 200)
    spend("2026-11-30", 300)
    spend("2026-10-20", 50, counts_for="2026-11-01")  # reported on 1 November
    _txn(client, type="transfer", date="2026-11-05", amount=9_000, source_id=bank["id"],
         destination_id=_acct(client, "Wallet", "cash")["id"])  # fmt: skip

    o = client.get("/api/overview?month=2026-11").json()
    assert [m["month"] for m in o["months"]] == ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"]
    assert [(m["income"], m["spending"]) for m in o["months"]] == [(70_000, 0), (0, 0), (0, 0), (0, 100), (0, 1_500), (0, 550)]
    assert (o["income"], o["spending"]) == (0, 550)
    # a finished month: every day, ending at its spending
    assert len(o["pace"]) == 30 and o["pace"][0] == 250 and o["pace"][28] == 250 and o["pace"][-1] == o["spending"]
    assert o["before"] == {"through": "2026-10-31", "income": 0, "spending": 1_500}  # a finished month: the whole one before
    assert len(o["pace_before"]) == 31 and o["pace_before"][0] == 1_000 and o["pace_before"][-1] == 1_500


def test_overview_pace_stops_at_today(client):
    from datetime import date

    from app.db import SessionLocal
    from app.modules.overview.service import flow

    bank = _acct(client, "Bank", "asset", 10_000_000)
    _txn(client, type="withdrawal", date="2026-11-03", amount=100, source_id=bank["id"], destination_name="Shop")
    _txn(client, type="withdrawal", date="2026-10-05", amount=40, source_id=bank["id"], destination_name="Shop")
    _txn(client, type="deposit", date="2026-10-05", amount=900, source_name="Employer", destination_id=bank["id"])
    _txn(client, type="deposit", date="2026-10-06", amount=7, source_name="Employer", destination_id=bank["id"])
    with SessionLocal() as db:
        nov = (date(2026, 11, 1), date(2026, 12, 1))
        assert flow(db, *nov, today=date(2026, 11, 5)).pace == [0, 0, 100, 100, 100]
        b = flow(db, *nov, today=date(2026, 11, 5)).before  # last month up to the same day
        assert (b.through, b.income, b.spending) == (date(2026, 10, 5), 900, 40)
        # an expense already dated after today is part of the month's spending, so the line reaches it
        assert flow(db, *nov, today=date(2026, 11, 2)).pace == [0, 0, 100]


def test_net_worth_is_kept_per_day(client):
    from datetime import date, timedelta

    from sqlalchemy import select

    from app.db import SessionLocal
    from app.modules.overview.models import NetWorthDay
    from app.modules.overview.service import balances, net_worth_before, record_today

    bank = _acct(client, "Bank", "asset", 1_000)
    first = client.get("/api/overview").json()
    assert first["net_worth_before"] is None  # nothing kept before today
    _txn(client, type="deposit", date="2026-11-01", amount=500, source_name="Employer", destination_id=bank["id"])
    client.get("/api/overview")
    assert client.get("/api/overview?month=2026-01").json()["net_worth_since"] is None  # only for the current month
    with SessionLocal() as db:
        rows = list(db.scalars(select(NetWorthDay)))
        assert [(r.day, r.net_worth, r.bank_cash) for r in rows] == [(date.today(), 1_500, 1_500)]  # one a day, the latest
        db.delete(rows[0])
        db.commit()
        # the last day before the month wins; without one, the first day kept in the month
        record_today(db, balances(db), date(2026, 11, 12))
        assert net_worth_before(db, date(2026, 11, 20)).day == date(2026, 11, 12)
        assert net_worth_before(db, date(2026, 11, 12)) is None
        record_today(db, balances(db), date(2026, 10, 30))
        record_today(db, balances(db), date(2026, 10, 3))
        assert net_worth_before(db, date(2026, 11, 20)).day == date(2026, 10, 30)
        record_today(db, balances(db), date.today() - timedelta(days=400))
    since = client.get("/api/overview").json()
    assert since["net_worth_before"] == 1_500 and since["net_worth_since"] < date.today().isoformat()
