"""Grocery tracking (modules/groceries). Made-up items, shops and prices."""

from datetime import date

from .helpers import spend


def _cat(client, name):
    return next(c["id"] for c in client.get("/api/categories").json() if c["name"] == name)


def _group(client, name):
    return next(g["id"] for g in client.get("/api/groceries/groups").json() if g["name"] == name)


def _item(client, name, unit="kg", group="Staples & grains", **extra):
    r = client.post("/api/groceries/items", json={"name": name, "unit": unit, "group_id": _group(client, group), **extra})
    assert r.status_code == 201, r.text
    return r.json()


def _buy(client, bank, day, lines, shop="Ramesh Kirana", **extra):
    r = client.post("/api/groceries/purchases", json={"date": day, "account_id": bank["id"], "shop": shop,
                                                     "lines": lines, **extra})  # fmt: skip
    assert r.status_code == 201, r.text
    return r.json()


def test_starter_groups_once_and_editable(client):
    groups = client.get("/api/groceries/groups").json()
    assert [g["name"] for g in groups][:3] == ["Staples & grains", "Dals & pulses", "Oil & ghee"]
    dairy = _group(client, "Dairy")
    assert client.put(f"/api/groceries/groups/{dairy}", json={"name": "Milk & curd"}).status_code == 200
    assert client.delete(f"/api/groceries/groups/{_group(client, 'Spices')}").status_code == 204
    names = [g["name"] for g in client.get("/api/groceries/groups").json()]
    assert "Milk & curd" in names and "Spices" not in names and "Dairy" not in names  # not seeded again
    assert client.post("/api/groceries/groups", json={"name": "milk & curd "}).status_code == 409
    assert client.post("/api/groceries/groups", json={"name": "Milk & curd"}).status_code == 409


def test_items_and_purchase_with_new_item_and_units(client, bank):
    rice = _item(client, "Rice", monthly_qty=10, expected_price=6_000)
    assert (rice["monthly_qty"], rice["expected_price"], rice["last_price"]) == (10, 6_000, None)
    assert client.post("/api/groceries/items", json={"name": "rice", "unit": "kg"}).status_code == 409
    p = _buy(client, bank, "2026-12-03", [
        {"item_id": rice["id"], "qty": 5, "unit": "kg", "amount": 32_500},
        {"name": "Turmeric", "group_id": _group(client, "Spices"), "qty": 200, "unit": "g", "amount": 6_000},
        {"name": "Eggs", "qty": 1, "unit": "dozen", "amount": 8_400},
    ], amount=50_000)  # fmt: skip
    assert (p["amount"], p["itemised"], p["other"]) == (50_000, 46_900, 3_100)
    assert p["payee"] == "Ramesh Kirana" and p["category"] == "Groceries"
    by = {ln["name"]: ln for ln in p["lines"]}
    assert (by["Rice"]["qty"], by["Rice"]["unit_price"]) == (5, 6_500)
    assert (by["Turmeric"]["qty"], by["Turmeric"]["unit"], by["Turmeric"]["unit_price"]) == (0.2, "kg", 30_000)
    assert (by["Eggs"]["qty"], by["Eggs"]["unit"], by["Eggs"]["unit_price"]) == (12, "piece", 700)
    assert by["Turmeric"]["group"] == "Spices"
    # the payment is an ordinary expense from the account
    t = client.get(f"/api/transactions/{p['transaction_id']}").json()
    assert (t["amount"], t["source"]["id"], t["category"]["name"]) == (50_000, bank["id"], "Groceries")
    items = {i["name"]: i for i in client.get("/api/groceries/items").json()}
    assert (items["Rice"]["last_price"], items["Rice"]["last_shop"], items["Rice"]["purchases"]) == (
        6_500,
        "Ramesh Kirana",
        1,
    )
    # a unit that doesn't fit the item
    bad = {"lines": [{"item_id": rice["id"], "qty": 1, "unit": "l", "amount": 100}]}
    assert client.put(f"/api/groceries/purchases/{p['transaction_id']}", json=bad).status_code == 422
    # an item on purchases can't be deleted (hide it instead), nor change unit
    assert client.delete(f"/api/groceries/items/{rice['id']}").status_code == 409
    body = {"name": "Rice", "unit": "pack"}
    assert client.put(f"/api/groceries/items/{rice['id']}", json=body).status_code == 422
    # deleting the payment takes its items with it
    assert client.delete(f"/api/transactions/{p['transaction_id']}").status_code == 204
    assert client.delete(f"/api/groceries/items/{rice['id']}").status_code == 204


def test_items_on_an_expense_you_recorded(client, bank):
    t = spend(client, bank, 80_000, payee="Zepto", desc="Zepto order", date="2026-12-05",
              category_id=_cat(client, "Quick Commerce"))  # fmt: skip
    milk = _item(client, "Milk", unit="l", group="Dairy")
    lines = {"lines": [{"item_id": milk["id"], "qty": 2, "unit": "l", "amount": 13_600},
                       {"name": "Paneer", "qty": 200, "unit": "g", "amount": 9_000}]}  # fmt: skip
    p = client.put(f"/api/groceries/purchases/{t['id']}", json=lines).json()
    assert (p["amount"], p["itemised"], p["other"], p["payee"]) == (80_000, 22_600, 57_400, "Zepto")
    # replace the lines
    p = client.put(f"/api/groceries/purchases/{t['id']}", json={"lines": lines["lines"][:1]}).json()
    assert [ln["name"] for ln in p["lines"]] == ["Milk"]
    assert client.get(f"/api/transactions/{t['id']}").json()["amount"] == 80_000  # untouched
    income = client.post("/api/transactions", json={"type": "deposit", "date": "2026-12-05", "amount": 100,
                                                    "description": "x", "destination_id": bank["id"],
                                                    "source_name": "Someone"}).json()  # fmt: skip
    assert client.put(f"/api/groceries/purchases/{income['id']}", json=lines).status_code == 422


def test_purchase_shows_what_the_payment_says(client, bank):
    t = spend(client, bank, 50_000, desc="milk, rice, onion", date="2026-12-05",
              category_id=_cat(client, "Groceries"), notes="for the week", tags=["home"])  # fmt: skip
    p = client.get(f"/api/groceries/purchases/{t['id']}").json()
    assert (p["description"], p["notes"], p["tags"]) == ("milk, rice, onion", "for the week", ["home"])


def test_month_list_needed_bought_left_and_changes(client, bank):
    rice = _item(client, "Rice", monthly_qty=10, expected_price=6_000)
    dal = _item(client, "Toor dal", group="Dals & pulses", monthly_qty=2, expected_price=15_000)
    oil = _item(client, "Sunflower oil", unit="l", group="Oil & ghee", monthly_qty=2)  # no price yet
    sugar = _item(client, "Sugar")  # not on the list
    _buy(client, bank, "2026-11-20", [{"item_id": oil["id"], "qty": 1, "unit": "l", "amount": 16_000}])
    _buy(client, bank, "2026-12-02", [{"item_id": rice["id"], "qty": 5, "unit": "kg", "amount": 32_500},
                                      {"item_id": dal["id"], "qty": 2, "unit": "kg", "amount": 31_000}])  # fmt: skip
    m = client.get("/api/groceries/month", params={"month": "2026-12"}).json()
    rows = {r["name"]: r for r in m["rows"]}
    assert set(rows) == {"Rice", "Toor dal", "Sunflower oil"}
    r = rows["Rice"]
    assert (r["needed"], r["bought"], r["left"], r["spent"], r["estimate"], r["done"]) == (10, 5, 5, 32_500, 60_000, False)
    assert rows["Toor dal"]["done"] and rows["Toor dal"]["left"] == 0
    assert rows["Sunflower oil"]["price"] == 16_000 and rows["Sunflower oil"]["estimate"] == 32_000  # last price
    assert m["estimate"] == 60_000 + 30_000 + 32_000
    assert (m["grocery_spend"], m["itemised"]) == (63_500, 63_500)
    assert [p["line_count"] for p in m["purchases"]] == [2]
    # groups in their order: staples, dals, oil
    assert [r["name"] for r in m["rows"]] == ["Rice", "Toor dal", "Sunflower oil"]
    # this month only: less rice, sugar as a one-off, oil ticked as bought
    base = "/api/groceries/month/2026-12/items"
    assert client.put(f"{base}/{rice['id']}", json={"qty": 8}).status_code == 204
    assert client.put(f"{base}/{sugar['id']}", json={"qty": 1}).status_code == 204
    assert client.put(f"{base}/{oil['id']}", json={"done": True}).status_code == 204
    rows = {r["name"]: r for r in client.get("/api/groceries/month", params={"month": "2026-12"}).json()["rows"]}
    assert (rows["Rice"]["needed"], rows["Rice"]["standing"], rows["Rice"]["changed"]) == (8, 10, True)
    assert rows["Sugar"]["one_off"] and rows["Sugar"]["needed"] == 1
    assert rows["Sunflower oil"]["done"] and rows["Sunflower oil"]["ticked"]
    # next month: the standing list again
    jan = {r["name"]: r for r in client.get("/api/groceries/month", params={"month": "2027-01"}).json()["rows"]}
    assert jan["Rice"]["needed"] == 10 and "Sugar" not in jan and not jan["Sunflower oil"]["done"]
    # back to the standing list
    assert client.delete(f"{base}/{rice['id']}").status_code == 204
    assert client.delete(f"{base}/{sugar['id']}").status_code == 204
    rows = {r["name"]: r for r in client.get("/api/groceries/month", params={"month": "2026-12"}).json()["rows"]}
    assert rows["Rice"]["needed"] == 10 and "Sugar" not in rows
    assert client.get("/api/groceries/month", params={"month": "2026-13"}).status_code == 422


def test_grocery_spend_counts_grocery_categories_and_the_budget(client, bank):
    groceries = _cat(client, "Groceries")
    spend(client, bank, 45_000, payee="Blinkit", date="2026-12-04", category_id=_cat(client, "Quick Commerce"))
    spend(client, bank, 20_000, payee="Sabzi Mandi", date="2026-12-06", category_id=groceries)
    spend(client, bank, 99_000, payee="Cafe", date="2026-12-06", category_id=_cat(client, "Dining"))  # not groceries
    b = client.post("/api/budgets", json={"name": "Home", "mode": "fixed", "amount": 1_000_000,
                                          "category_ids": [groceries]})  # fmt: skip
    assert b.status_code == 201, b.text
    m = client.get("/api/groceries/month", params={"month": "2026-12"}).json()
    assert (m["grocery_spend"], m["itemised"]) == (65_000, 0)
    assert len(m["purchases"]) == 2 and all(p["line_count"] == 0 for p in m["purchases"])
    assert m["budget"]["name"] == "Home" and m["budget"]["spent"] == 20_000


def test_report_and_price_changes(client, bank):
    dal = _item(client, "Toor dal", group="Dals & pulses")
    milk = _item(client, "Milk", unit="l", group="Dairy")
    for day, dal_amt, milk_amt in [("2026-09-05", 30_000, 34_000), ("2026-10-05", 30_000, 34_000),
                                   ("2026-11-05", 31_000, 34_000), ("2026-12-05", 35_600, 34_000)]:  # fmt: skip
        _buy(client, bank, day, [{"item_id": dal["id"], "qty": 2, "unit": "kg", "amount": dal_amt},
                                 {"item_id": milk["id"], "qty": 5, "unit": "l", "amount": milk_amt}])  # fmt: skip
    r = client.get("/api/groceries/report", params={"month": "2026-12"}).json()
    assert [t["month"] for t in r["trend"]] == ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"]
    assert (r["spend"], r["prev_spend"]) == (69_600, 65_000)
    items = {i["name"]: i for i in r["items"]}
    assert (items["Toor dal"]["avg_price"], items["Toor dal"]["prev_avg_price"]) == (17_800, 15_500)
    assert items["Milk"]["qty"] == 5 and items["Milk"]["spent"] == 34_000
    assert {g["group"]: g["spent"] for g in r["groups"]} == {"Dals & pulses": 35_600, "Dairy": 34_000}
    prices = client.get("/api/groceries/prices").json()
    assert prices[0]["name"] == "Toor dal" and len(prices[0]["points"]) == 4
    # latest 178/kg (5 Dec) against the 90 days before it: Oct + Nov, (300+310)*100/4 kg = 152.50/kg
    assert (prices[0]["latest"], prices[0]["before"], prices[0]["change_pct"]) == (17_800, 15_250, 16.7)
    assert prices[1]["name"] == "Milk" and prices[1]["change_pct"] == 0
    # bought twice in one month: compared with the earlier one
    _buy(client, bank, "2026-12-20", [{"item_id": milk["id"], "qty": 2, "unit": "l", "amount": 14_000}])
    milk_p = next(p for p in client.get("/api/groceries/prices").json() if p["name"] == "Milk")
    assert (milk_p["latest"], milk_p["before"], milk_p["change_pct"]) == (7_000, 6_800, 2.9)


def test_dates_count_for_month(client, bank):
    """A purchase moved to another month (Counts for) is counted there, like other month reports."""
    rice = _item(client, "Rice", monthly_qty=10)
    p = _buy(client, bank, "2026-11-30", [{"item_id": rice["id"], "qty": 10, "unit": "kg", "amount": 60_000}])
    t = client.get(f"/api/transactions/{p['transaction_id']}").json()
    body = {"type": "withdrawal", "date": t["date"], "amount": t["amount"], "description": t["description"],
            "source_id": bank["id"], "category_id": t["category"]["id"], "counts_for": "2026-12-01"}  # fmt: skip
    assert client.put(f"/api/transactions/{t['id']}", json=body).status_code == 200
    dec = {r["name"]: r for r in client.get("/api/groceries/month", params={"month": "2026-12"}).json()["rows"]}
    assert dec["Rice"]["bought"] == 10 and dec["Rice"]["done"]
    assert date(2026, 12, 1)  # keep the import used
