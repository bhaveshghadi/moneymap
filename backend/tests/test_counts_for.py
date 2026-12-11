"""A transaction can count for another month in the month reports (salary credited early). Made-up data."""

from .helpers import balance, cat_id, spend

NOV29, DEC1 = "2026-11-29", "2026-12-01"


def _salary(client, bank, **extra):
    body = {"type": "deposit", "date": NOV29, "amount": 80_000_00, "description": "Salary",
            "source_name": "Employer", "destination_id": bank["id"], **extra}  # fmt: skip
    r = client.post("/api/transactions", json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _income(client, month):
    return client.get(f"/api/overview?month={month}").json()["income"]


def test_salary_counts_for_next_month_in_the_overview(client, bank):
    before = balance(client, bank["id"])
    t = _salary(client, bank, counts_for="2026-12-15")  # any day of the month
    assert t["date"] == NOV29 and t["counts_for"] == DEC1
    assert _income(client, "2026-11") == 0 and _income(client, "2026-12") == 80_000_00
    assert balance(client, bank["id"]) == before + 80_000_00  # the balance moves on the real date


def test_own_month_is_stored_as_none_and_edits_keep_or_clear_it(client, bank):
    assert _salary(client, bank, counts_for="2026-11-05")["counts_for"] is None
    t = _salary(client, bank, counts_for=DEC1)
    body = {"type": "deposit", "date": NOV29, "amount": 80_000_00, "description": "Salary (edited)",
            "source_name": "Employer", "destination_id": bank["id"], "counts_for": DEC1}  # fmt: skip
    r = client.put(f"/api/transactions/{t['id']}", json=body)
    assert r.status_code == 200 and r.json()["counts_for"] == DEC1
    body["counts_for"] = None
    assert client.put(f"/api/transactions/{t['id']}", json=body).json()["counts_for"] is None
    assert _income(client, "2026-12") == 0


def test_bulk_edit_keeps_it(client, bank):
    t = _salary(client, bank, counts_for=DEC1)
    r = client.post("/api/transactions/bulk", json={"ids": [t["id"]], "add_tags": ["pay"]})
    assert r.status_code == 200, r.text
    assert client.get(f"/api/transactions/{t['id']}").json()["counts_for"] == DEC1


def test_budgets_categories_and_analysis_follow_it(client, bank):
    dining = cat_id(client, "Dining")
    b = client.post("/api/budgets", json={"name": "Food", "category_ids": [dining]}).json()
    spend(client, bank, 1_000_00, category_id=dining, date=NOV29, counts_for=DEC1)
    spend(client, bank, 500_00, category_id=dining, date=NOV29)
    _salary(client, bank, counts_for=DEC1)

    def spent(month):
        return next(x for x in client.get(f"/api/budgets?month={month}").json()["budgets"] if x["id"] == b["id"])

    assert spent("2026-11")["spent"] == 500_00 and spent("2026-12")["spent"] == 1_000_00

    a = client.get("/api/transactions/analysis", params={"date_from": DEC1, "date_to": "2026-12-31"}).json()
    assert a["totals"]["inflow"] == 80_000_00 and a["totals"]["outflow"] == 1_000_00
    assert a["previous"]["outflow"] == 500_00
    assert next(p for p in a["trend"] if p["start"] == DEC1)["inflow"] == 80_000_00
