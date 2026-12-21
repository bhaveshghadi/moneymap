"""Category suggestions (categories/suggest.py): rules, then your history, then common merchants.
Made-up transactions only."""

from datetime import date, timedelta


def _cat(client, name: str) -> int:
    return next(c["id"] for c in client.get("/api/categories").json() if c["name"] == name)


def _spend(client, bank, desc: str, category: str, on: date | None = None, payee: str | None = None, deposit=False):
    body = {
        "type": "deposit" if deposit else "withdrawal",
        "date": (on or date.today()).isoformat(),
        "amount": 50_000,
        "description": desc,
        "category_id": _cat(client, category),
    }
    body["destination_id" if deposit else "source_id"] = bank["id"]
    if payee:
        body["source_name" if deposit else "destination_name"] = payee
    r = client.post("/api/transactions", json=body)
    assert r.status_code == 201, r.text


def _suggest(client, text: str, type_: str = "withdrawal", **extra):
    r = client.get("/api/categories/suggest", params={"text": text, "type": type_, **extra})
    assert r.status_code == 200, r.text
    return r.json()


def test_your_past_transactions_with_the_same_words(client, bank):
    for _ in range(3):
        _spend(client, bank, "AMAZON PAY IN E COMMERC -BANGALORE", "Shopping")
    _spend(client, bank, "AMAZON PAY IN GROCERY -BANGALORE", "Groceries")

    s = _suggest(client, "AMAZON PAY IN E COMMERC -MUMBAI")
    assert s[0]["name"] == "Shopping" and s[0]["source"] == "history"
    assert s[0]["reason"] == "3 of your 4 past “Amazon” transactions"
    # both words shared beats one word shared three times
    s = _suggest(client, "AMAZON PAY IN GROCERY")
    assert [x["name"] for x in s[:2]] == ["Groceries", "Shopping"]
    assert s[0]["reason"] == "Like your past “Grocery” transaction"
    assert len(s) <= 3 and len({x["category_id"] for x in s}) == len(s)


def test_recent_transactions_count_more(client, bank):
    long_ago = date.today() - timedelta(days=900)
    for _ in range(3):
        _spend(client, bank, "Sharma Stores", "Household", on=long_ago)
    _spend(client, bank, "Sharma Stores", "Groceries")
    assert _suggest(client, "SHARMA STORES")[0]["name"] == "Groceries"


def test_a_rule_comes_first(client, bank):
    for _ in range(2):
        _spend(client, bank, "Zomato order", "Dining")
    rule = {
        "title": "Zomato is delivery",
        "conditions": [{"type": "description_contains", "value": "zomato"}],
        "actions": [{"type": "set_category", "value": _cat(client, "Food Delivery")}],
    }
    assert client.post("/api/rules", json=rule).status_code == 201
    s = _suggest(client, "ZOMATO LIMITED - NEW DELHI")
    assert s[0]["name"] == "Food Delivery" and s[0]["source"] == "rule" and s[0]["reason"] == "Rule: Zomato is delivery"
    assert s[1]["name"] == "Dining"


def test_common_merchants_when_there_is_no_history(client, bank):
    s = _suggest(client, "SWIGGY PVT LTD FOOD1 -BENGALURU")
    assert [x["name"] for x in s] == ["Food Delivery", "Dining"] and s[0]["reason"] == "Usual for Swiggy"
    assert _suggest(client, "NEFT SALARY NOV 2026 EXAMPLE CORP", "deposit")[0]["name"] == "Salary"
    # only categories you still have
    client.delete(f"/api/categories/{_cat(client, 'Food Delivery')}")
    assert [x["name"] for x in _suggest(client, "Swiggy")] == ["Dining"]
    # nothing known: nothing suggested
    assert _suggest(client, "XYZ 12345") == []
    # transfers have no category
    assert client.get("/api/categories/suggest", params={"text": "x", "type": "transfer"}).status_code == 422


def test_stand_in_payee_names_are_not_matched(client, bank):
    # entered by hand with no payee: the payee is a stand-in named after the category
    _spend(client, bank, "weekly shop", "Groceries")
    s = _suggest(client, "Groceries")
    assert all(x["source"] != "history" for x in s)
    # a real payee is matched
    _spend(client, bank, "monthly", "Household", payee="Patel Kirana")
    assert _suggest(client, "PATEL")[0]["name"] == "Household"


def test_income_only_suggests_income_categories(client, bank):
    _spend(client, bank, "Example Corp payout", "Business / Freelance", deposit=True, payee="Example Corp")
    _spend(client, bank, "Example Corp lunch", "Dining")
    assert [x["name"] for x in _suggest(client, "EXAMPLE CORP", "deposit")] == ["Business / Freelance"]
    assert [x["name"] for x in _suggest(client, "EXAMPLE CORP")] == ["Dining"]


def test_a_few_past_transactions_sharing_one_word_go_after_common_merchants(client, bank):
    loan = next(c["id"] for c in client.get("/api/categories").json() if c["name"] == "Loan / EMI")
    for d in ("2026-11-01", "2026-12-01"):
        client.post("/api/transactions", json={"type": "withdrawal", "date": d, "amount": 50_000,
                                               "description": "Amazon Paylater", "source_id": bank["id"],
                                               "destination_name": "Amazon Paylater", "category_id": loan})  # fmt: skip
    got = client.get("/api/categories/suggest", params={"text": "Amazon Pay In Grocery", "type": "withdrawal"}).json()
    assert [g["name"] for g in got][:2] == ["Groceries", "Shopping"] and got[2]["name"] == "Loan / EMI"
    # the same words in full: your history first
    got = client.get("/api/categories/suggest", params={"text": "Amazon Paylater", "type": "withdrawal"}).json()
    assert got[0]["name"] == "Loan / EMI"
    # fewer of your words, but those transactions were about more ("Paylater"): still common first
    got = client.get("/api/categories/suggest", params={"text": "Amazon Pay In E Commerce", "type": "withdrawal"})
    assert got.json()[0]["name"] == "Shopping"
