"""People: more coming back than you lent, and money kept for someone."""

from datetime import date, timedelta

from .helpers import balance, cat_id, spend

TODAY = date.today()
FIRST = TODAY.replace(day=1)


def _lend(client, bank, amount=10_000_00, person="Ravi"):
    r = client.post("/api/investments", json={"kind": "lent", "person": person, "amount": amount, "money": "bank",
                                              "start_date": str(FIRST), "pay_from_id": bank["id"]})  # fmt: skip
    assert r.status_code == 201, r.text
    return r.json()


def _keep(client, amount=50_000_00, bank=None, **extra):
    body = {"person": "Asha", "amount": amount, "date": str(FIRST), "bank_id": bank["id"] if bank else None, **extra}
    r = client.post("/api/people/kept", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _back(client, lent, bank, amount, how="move", **extra):
    body = {"amount": amount, "date": str(TODAY), "bank_id": bank["id"], **extra}
    r = client.post(f"/api/investments/{lent['id']}/{how}", json={"direction": "out", **body})
    assert r.status_code == 200, r.text
    return r.json()


def _income(client, bank, amount, desc, **extra):
    r = client.post("/api/transactions", json={"type": "deposit", "date": str(TODAY), "amount": amount,
                                               "description": desc, "destination_id": bank["id"], **extra})  # fmt: skip
    assert r.status_code == 201, r.text
    return r.json()


# ---------------------------------------------------------------- more came back than you lent


def test_extra_money_back_is_income_the_rest_is_not(client, bank):
    lent = _lend(client, bank)
    assert lent["still_out"] == 10_000_00
    part = _back(client, lent, bank, 4_000_00)
    assert part["still_out"] == 6_000_00 and part["extra"] == 0
    client.patch(f"/api/investments/{lent['id']}", json={"maturity_date": str(TODAY)})
    assert [d["amount"] for d in client.get("/api/overview").json()["investment_dues"]] == [6_000_00]
    done = _back(client, lent, bank, 7_000_00)
    assert client.get("/api/overview").json()["investment_dues"] == []
    assert done["still_out"] == 0 and done["extra"] == 1_000_00
    assert done["gain"] == 1_000_00 and done["value"] == 0
    extra = next(m for m in done["moves"] if m["type"] == "deposit")
    assert extra["amount"] == 1_000_00 and extra["category"]["name"] == "Gift"
    assert extra["description"] == "Extra from Ravi"
    ov = client.get("/api/overview").json()
    assert ov["income"] == 1_000_00 and ov["spending"] == 0
    assert balance(client, bank["id"]) == 10_000_000 + 1_000_00
    # it isn't offered as a payment to move here again
    assert client.get(f"/api/investments/{lent['id']}/linkable").json() == []
    assert client.delete(f"/api/investments/{lent['id']}").status_code == 204
    assert balance(client, bank["id"]) == 10_000_000


def test_closing_with_extra_and_your_own_category(client, bank):
    lent = _lend(client, bank)
    other = cat_id(client, "Other Income")
    r = client.post(f"/api/investments/{lent['id']}/close", json={
        "amount": 10_500_00, "date": str(TODAY), "bank_id": bank["id"], "extra_category_id": cat_id(client, "Groceries")})  # fmt: skip
    assert r.status_code == 422
    done = _back(client, lent, bank, 10_500_00, how="close", extra_category_id=other)
    assert done["status"] == "closed" and done["extra"] == 500_00 and done["gain"] == 500_00
    assert next(m for m in done["moves"] if m["type"] == "deposit")["category"]["name"] == "Other Income"


def test_extra_recorded_as_a_plain_transfer_can_be_split_later(client, bank):
    lent = _lend(client, bank)
    for amount in (10_000_00, 300_00, 700_00):  # the last two are all extra
        r = client.post("/api/transactions", json={"type": "transfer", "date": str(TODAY), "amount": amount,
                                                   "description": "Back", "source_id": lent["id"],
                                                   "destination_id": bank["id"]})  # fmt: skip
        assert r.status_code == 201, r.text
    url = f"/api/investments/{lent['id']}"
    assert client.get(url).json()["still_out"] == -1_000_00
    done = client.post(f"{url}/extra", json={}).json()
    assert done["still_out"] == 0 and done["extra"] == 1_000_00 and done["gain"] == 1_000_00
    assert sorted(m["amount"] for m in done["moves"] if m["type"] == "deposit") == [300_00, 700_00]
    assert client.post(f"{url}/extra", json={}).status_code == 422
    assert balance(client, bank["id"]) == 10_000_000 + 1_000_00


def test_linking_income_splits_the_extra_and_the_statement_row_is_a_duplicate(client, bank):
    from app.db import SessionLocal
    from app.modules.statements.models import StatementRow
    from app.modules.statements.review import find_duplicate

    lent = _lend(client, bank)
    t = _income(client, bank, 11_000_00, "UPI/RAVI/thanks", category_id=cat_id(client, "Other Income"))
    r = client.post(f"/api/investments/{lent['id']}/link", json={"ids": [t["id"]]})
    assert r.status_code == 200, r.text
    inv = r.json()["investment"]
    assert inv["still_out"] == 0 and inv["extra"] == 1_000_00
    assert next(m for m in inv["moves"] if m["type"] == "deposit")["category"]["name"] == "Other Income"
    row = StatementRow(date=TODAY, amount=11_000_00, description="UPI/RAVI/thanks", payee="Ravi")
    with SessionLocal() as db:
        assert find_duplicate(db, row, bank["id"], set()) == t["id"]
        assert find_duplicate(db, row, bank["id"], {t["id"]}) is None
        row.amount = 11_001_00
        assert find_duplicate(db, row, bank["id"], set()) is None


# ---------------------------------------------------------------- money you keep for someone


def test_kept_money_is_not_income_and_not_yours(client, bank):
    k = _keep(client, bank=bank, return_by=str(TODAY + timedelta(days=30)), notes="For the wedding")
    assert (k["name"], k["keeping"], k["overdue"]) == ("Kept for Asha", 50_000_00, False)
    assert k["moves"][0]["type"] == "transfer"
    ov = client.get("/api/overview").json()
    assert ov["income"] == 0 and ov["kept"] == 50_000_00
    assert ov["net_worth"] == 10_000_000  # it's in the bank but it isn't yours
    assert balance(client, bank["id"]) == 10_000_000 + 50_000_00

    url = f"/api/people/kept/{k['id']}"
    body = {"direction": "in", "amount": 5_000_00, "date": str(TODAY), "bank_id": bank["id"]}
    assert client.post(f"{url}/move", json=body).json()["keeping"] == 55_000_00
    r = client.post(f"{url}/move", json={**body, "direction": "out", "amount": 55_000_01})
    assert r.status_code == 422 and "55,000.00" in r.text
    out = client.post(f"{url}/move", json={**body, "direction": "out", "amount": 20_000_00}).json()
    assert (out["received"], out["given_back"], out["keeping"]) == (55_000_00, 20_000_00, 35_000_00)
    people = client.get("/api/people").json()
    assert people["keeping"] == 35_000_00 and people["to_come_back"] == 0

    client.post(f"{url}/move", json={**body, "direction": "out", "amount": 35_000_00})
    open_ = client.get("/api/accounts?type=held&include_inactive=false").json()
    assert open_ == []  # all given back: no longer offered in forms
    ov = client.get("/api/overview").json()
    assert ov["spending"] == ov["income"] == ov["kept"] == 0 and ov["net_worth"] == 10_000_000
    plan = client.get("/api/savings-plan").json()
    assert plan["income"] == 0


def test_kept_money_already_in_the_bank(client, bank):
    k = _keep(client, amount=20_000_00)
    assert balance(client, bank["id"]) == 10_000_000 and k["opening"] == 20_000_00 and k["since"] == str(FIRST)
    assert client.get("/api/overview").json()["net_worth"] == 10_000_000 - 20_000_00
    url = f"/api/people/kept/{k['id']}"
    r = client.patch(url, json={"person": "Asha Rao", "opening": 25_000_00, "return_by": str(TODAY - timedelta(days=1))})
    assert r.json()["name"] == "Kept for Asha Rao" and r.json()["keeping"] == 25_000_00 and r.json()["overdue"]
    assert client.delete(url).status_code == 204
    assert client.get("/api/overview").json()["net_worth"] == 10_000_000
    assert client.get(url).status_code == 404


def test_paid_something_for_them_with_a_card(client, bank):
    card = client.post("/api/cards", json={"name": "Blue Card", "last4": "9876", "statement_day": 12,
                                           "due_mode": "days_after", "due_value": 20}).json()  # fmt: skip
    k = _keep(client, bank=bank)
    body = {"direction": "out", "amount": 2_000_00, "date": str(TODAY), "bank_id": card["id"]}
    r = client.post(f"/api/people/kept/{k['id']}/move", json={**body, "description": "Asha's medicines"})
    assert r.status_code == 200 and r.json()["keeping"] == 48_000_00
    ov = client.get("/api/overview").json()
    assert ov["spending"] == 0 and ov["cards_owed"] == 2_000_00 and ov["net_worth"] == 10_000_000
    assert client.post(f"/api/people/kept/{k['id']}/move", json={**body, "direction": "in"}).status_code == 422


def test_link_payments_already_recorded(client, bank):
    got = _income(client, bank, 30_000_00, "NEFT ASHA RAO")
    salary = _income(client, bank, 80_000_00, "Salary")
    gave = spend(client, bank, 5_000_00, payee="Asha", desc="Cash to her", date=str(TODAY))
    k = _keep(client, amount=30_000_00)  # entered as "already in my balance"
    url = f"/api/people/kept/{k['id']}"
    rows = client.get(f"{url}/linkable").json()
    assert {r["transaction_id"] for r in rows if r["named"]} == {got["id"], gave["id"]}
    assert rows[-1]["transaction_id"] == salary["id"]
    assert [r["transaction_id"] for r in client.get(f"{url}/linkable?q=80,000").json()] == [salary["id"]]
    r = client.post(f"{url}/link", json={"ids": [got["id"], gave["id"]], "lower_opening": True}).json()
    assert (r["opening"], r["received"], r["keeping"]) == (0, 30_000_00, 25_000_00)
    ov = client.get("/api/overview").json()
    assert ov["income"] == 80_000_00 and ov["spending"] == 0


def test_kept_accounts_only_take_transfers(client, bank):
    k = _keep(client, bank=bank)
    body = {"date": str(TODAY), "amount": 100, "description": "x"}
    assert client.post("/api/transactions", json={**body, "type": "withdrawal", "source_id": k["id"],
                                                  "destination_name": "Shop"}).status_code == 422  # fmt: skip
    assert client.post("/api/transactions", json={**body, "type": "deposit", "destination_id": k["id"],
                                                  "source_name": "X"}).status_code == 422  # fmt: skip
    assert client.post("/api/accounts", json={"name": "Z", "type": "held"}).status_code == 422
    assert _keep(client)["name"] == "Kept for Asha (2)"
