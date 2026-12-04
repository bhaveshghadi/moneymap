"""Bulk edit on the Transactions page, and "the others from the same payee". Made-up data."""

from app.db import SessionLocal
from app.modules.rules.models import Rule

from .helpers import balance, cat_id, spend


def _bulk(client, ids, **change):
    r = client.post("/api/transactions/bulk", json={"ids": ids, **change})
    assert r.status_code == 200, r.text
    return r.json()


def _get(client, tid):
    return client.get(f"/api/transactions/{tid}").json()


def test_set_category_on_many_skips_what_doesnt_fit(client, bank):
    a = spend(client, bank, 100_00, payee="Zomato")
    b = spend(client, bank, 200_00, payee="Zomato")
    pay = client.post("/api/transactions", json={"type": "deposit", "date": a["date"], "amount": 500_00,
                                                 "description": "Pay", "source_name": "Employer",
                                                 "destination_id": bank["id"]}).json()  # fmt: skip
    dining = cat_id(client, "Dining")
    r = _bulk(client, [a["id"], b["id"], pay["id"]], category_id=dining)
    assert r["changed"] == 2 and [s["id"] for s in r["skipped"]] == [pay["id"]]
    assert _get(client, a["id"])["category"]["name"] == "Dining"
    assert _get(client, a["id"])["destination"]["name"] == "Zomato"  # the payee is kept
    assert _get(client, pay["id"])["category"] is None  # left exactly as it was
    r = _bulk(client, [a["id"]], category_id=None)
    assert _get(client, a["id"])["category"] is None


def test_tags_add_and_remove(client, bank):
    a = spend(client, bank, 100_00, tags=["old", "keep"])
    _bulk(client, [a["id"]], add_tags=["trip", "Keep"], remove_tags=["OLD"])
    assert _get(client, a["id"])["tags"] == ["keep", "trip"]


def test_make_transfers(client, bank):
    card = client.post("/api/accounts", json={"name": "Wallet", "type": "cash", "opening_balance": 0}).json()
    a = spend(client, bank, 1_000_00, payee="Wallet top-up", category_id=cat_id(client, "Dining"))
    r = _bulk(client, [a["id"]], transfer_account_id=card["id"])
    assert r["changed"] == 1
    t = _get(client, a["id"])
    assert t["type"] == "transfer" and t["destination"]["id"] == card["id"] and t["category"] is None
    assert balance(client, card["id"]) == 1_000_00 and balance(client, bank["id"]) == 10_000_000 - 1_000_00
    again = _bulk(client, [a["id"]], transfer_account_id=card["id"])
    assert again["changed"] == 0 and again["skipped"][0]["reason"] == "already a transfer"
    payee = next(x for x in client.get("/api/accounts").json() if x["type"] == "expense")
    r = client.post("/api/transactions/bulk", json={"ids": [a["id"]], "transfer_account_id": payee["id"]})
    assert r.status_code == 422  # only your own accounts


def test_others_from_the_same_payee(client, bank):
    dining = cat_id(client, "Dining")
    a = spend(client, bank, 100_00, payee="Zomato")
    b = spend(client, bank, 200_00, payee="Zomato")
    c = spend(client, bank, 300_00, payee="Zomato", category_id=dining)  # already right
    spend(client, bank, 50_00, payee="Swiggy")
    body = {**{k: v for k, v in _get(client, a["id"]).items() if k in ("type", "date", "amount", "description")},
            "source_id": bank["id"], "category_id": dining, "tags": []}  # fmt: skip
    assert client.put(f"/api/transactions/{a['id']}", json=body).status_code == 200
    sim = client.get(f"/api/transactions/{a['id']}/similar").json()
    assert sim["payee"] == "Zomato" and sim["ids"] == [b["id"]]
    assert c["id"] not in sim["ids"]
    _bulk(client, sim["ids"], category_id=dining)
    assert client.get(f"/api/transactions/{a['id']}/similar").json()["ids"] == []
    with SessionLocal() as db:
        assert db.query(Rule).count() == 0  # applying to the others never makes a rule


def test_no_payee_to_match_on(client, bank):
    # no payee typed: the hidden stand-in is named after the category, which isn't a real payee
    r = client.post("/api/transactions", json={"type": "withdrawal", "date": "2026-11-01", "amount": 100,
                                               "description": "x", "source_id": bank["id"],
                                               "category_id": cat_id(client, "Groceries")}).json()  # fmt: skip
    spend(client, bank, 200, payee="Groceries")
    assert client.get(f"/api/transactions/{r['id']}/similar").json() == {"payee": None, "ids": []}
