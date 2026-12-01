"""The balance after each transaction on one account (like a statement's Balance column), and the
check against balances printed on imported statements. Made-up data."""

from datetime import date, timedelta

from .helpers import spend

D1 = str(date.today() - timedelta(days=3))
D2 = str(date.today() - timedelta(days=2))


def _page(client, account_id, **params):
    return client.get("/api/transactions", params={"account_id": account_id, **params}).json()["items"]


def _income(client, bank, amount, d, payer="Employer"):
    r = client.post("/api/transactions", json={"type": "deposit", "date": d, "amount": amount, "description": "Pay",
                                               "source_name": payer, "destination_id": bank["id"]})  # fmt: skip
    assert r.status_code == 201, r.text
    return r.json()


def test_balance_after_each_transaction(client, bank):
    a = spend(client, bank, 1_000_00, date=D1, payee="Cafe")
    b = _income(client, bank, 5_000_00, D1)
    c = spend(client, bank, 200_00, date=D2, payee="Shop")
    rows = _page(client, bank["id"])
    by_id = {r["id"]: r["balance_after"] for r in rows}
    start = 10_000_000
    assert by_id[a["id"]] == start - 1_000_00
    assert by_id[b["id"]] == start - 1_000_00 + 5_000_00
    assert by_id[c["id"]] == start + 4_000_00 - 200_00
    newest = rows[0]
    assert newest["id"] == c["id"]
    assert newest["balance_after"] == client.get(f"/api/accounts/{bank['id']}").json()["balance"]


def test_other_filters_keep_the_real_account_balance(client, bank):
    spend(client, bank, 1_000_00, date=D1, payee="Cafe")
    c = spend(client, bank, 200_00, date=D2, payee="Shop")
    only = _page(client, bank["id"], q="Shop")
    assert [r["id"] for r in only] == [c["id"]]
    assert only[0]["balance_after"] == 10_000_000 - 1_200_00  # not just the rows on screen


def test_no_balance_without_one_own_account(client, bank):
    spend(client, bank, 100_00)
    assert all(r["balance_after"] is None for r in client.get("/api/transactions").json()["items"])
    payee = next(a for a in client.get("/api/accounts").json() if a["type"] == "expense")
    assert all(r["balance_after"] is None for r in _page(client, payee["id"]))


def test_transfers_count_on_both_sides(client, bank):
    wallet = client.post("/api/accounts", json={"name": "Wallet", "type": "cash", "opening_balance": 0}).json()
    t = client.post("/api/transactions", json={"type": "transfer", "date": D1, "amount": 300_00,
                                               "description": "ATM", "source_id": bank["id"],
                                               "destination_id": wallet["id"]}).json()  # fmt: skip
    assert _page(client, bank["id"])[0]["balance_after"] == 10_000_000 - 300_00
    assert _page(client, wallet["id"])[0]["balance_after"] == 300_00
    assert _page(client, wallet["id"])[0]["id"] == t["id"]


def test_statement_balance_check(client, bank):
    from app.db import SessionLocal
    from app.modules.statements.models import StatementImport, StatementRow

    a = spend(client, bank, 1_000_00, date=D1, payee="Cafe")
    b = spend(client, bank, 500_00, date=D1, payee="Shop")
    c = spend(client, bank, 200_00, date=D2, payee="Bakery")
    with SessionLocal() as db:
        imp = StatementImport(filename="s.pdf", doc_type="bank_statement", text="", account_id=bank["id"],
                              status="imported")  # fmt: skip
        db.add(imp)
        db.flush()
        rows = [
            # the bank lists the same-day rows the other way round: still a match
            (a, D1, -1_000_00, 10_000_000 - 1_500_00),
            (b, D1, -500_00, 10_000_000 - 500_00),
            # a transaction before this one is missing in MoneyMap: the bank's balance is lower
            (c, D2, -200_00, 10_000_000 - 1_500_00 - 200_00 - 99_00),
        ]
        for i, (t, d, amt, bal) in enumerate(rows):
            db.add(StatementRow(import_id=imp.id, idx=i, date=date.fromisoformat(d), amount=amt, description="x",
                                raw="x", kind="expense", payee="x", balance=bal, transaction_id=t["id"]))  # fmt: skip
        db.commit()
    by_id = {r["id"]: r for r in _page(client, bank["id"])}
    assert by_id[a["id"]]["balance_ok"] is True and by_id[b["id"]]["balance_ok"] is True
    assert by_id[c["id"]]["balance_ok"] is False
    assert by_id[c["id"]]["statement_balance"] == 10_000_000 - 1_700_00 - 99_00
