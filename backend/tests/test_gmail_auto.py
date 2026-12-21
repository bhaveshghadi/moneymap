# ruff: noqa: F811 — the fixtures imported from test_gmail are used as arguments
"""Automatic Gmail check (modules/gmail/auto.py) against the fake Gmail from test_gmail. Made-up emails."""

from datetime import datetime, timedelta

from app.modules.gmail import auto as gauto
from app.modules.gmail import client as gclient

from .test_gmail import connected, fake  # noqa: F401 — fixtures
from .test_sms import _key, _send

HDFC_ALERTS = {"on": True, "every": 5, "alerts": True, "statements": False, "providers": ["hdfc-bank"]}


def _inbox(client):
    return {i["id"]: i for i in client.get("/api/inbox", params={"status": "all"}).json()["items"]}


def test_off_until_switched_on(client, connected, fake):
    got = client.get("/api/gmail/auto").json()
    assert got["on"] is False and got["connected"] is True and got["next_check_at"] is None
    assert client.put("/api/gmail/auto", json={**HDFC_ALERTS, "every": 7}).status_code == 422  # 5, 15 or 30


def test_new_alert_email_lands_in_the_inbox_once(client, connected, fake):
    got = client.put("/api/gmail/auto", json=HDFC_ALERTS).json()
    assert got["on"] is True and got["next_check_at"] is not None
    got = client.post("/api/gmail/auto/check").json()
    assert got["last_error"] is None and got["last_new"] == 1
    assert all("after:" in q and "before:" not in q for q in fake.queries)  # since the last check, not by date
    items = _inbox(client)
    assert list(items) == ["m4"] and items["m4"]["status"] == "new"  # statements weren't asked for
    runs = client.get("/api/gmail/runs").json()
    assert len(runs) == 1 and runs[0]["status"] == "done" and runs[0]["message_count"] == 1

    # nothing new: no new fetch in the list, nothing downloaded again
    fake.full_gets.clear()
    assert client.post("/api/gmail/auto/check").json()["last_new"] == 0
    assert fake.full_gets == [] and len(client.get("/api/gmail/runs").json()) == 1


def test_statements_when_chosen(client, connected, fake):
    client.put("/api/gmail/auto", json={**HDFC_ALERTS, "statements": True})
    assert client.post("/api/gmail/auto/check").json()["last_new"] == 3
    items = _inbox(client)
    assert set(items) == {"m1", "m3", "m4"} and items["m1"]["attachments"]


def test_same_payment_by_sms_and_email_is_kept_once(client, connected, fake):
    client.put("/api/gmail/auto", json=HDFC_ALERTS)
    client.post("/api/gmail/auto/check")  # the alert email for ₹450 from account 1234, 12 Nov 19:00
    key = _key(client)
    sms = "Rs 450.00 debited from A/c XX1234 on 12-11-26 to VPA swiggy@icici. Not you? Call us."
    assert _send(client, key, sms, received_at="2026-11-12T19:04:00").json() == {"result": "duplicate"}
    other = _send(client, key, sms.replace("450.00", "451.00"), received_at="2026-11-12T19:04:00").json()
    assert other == {"result": "new"}  # a different amount is a different payment
    sms_items = [i for i in _inbox(client).values() if i["source"] == "sms"]
    twin = next(i for i in sms_items if i["twin_id"])
    assert twin["status"] == "ignored" and twin["twin_id"] == "m4"


def test_a_problem_is_reported_and_looked_at_again(client, connected, fake, monkeypatch):
    client.put("/api/gmail/auto", json=HDFC_ALERTS)

    def broken(db, mailbox=None):
        raise gclient.GmailError("Google rejected the Gmail token. Reconnect it in Settings.")

    monkeypatch.setattr(gclient, "api_for", broken)
    got = client.post("/api/gmail/auto/check").json()
    assert "Reconnect" in got["last_error"] and got["last_check_at"] is not None
    monkeypatch.setattr(gclient, "api_for", lambda db, mailbox=None: fake)
    got = client.post("/api/gmail/auto/check").json()
    assert got["last_error"] is None and got["last_new"] == 1  # the window wasn't moved on by the failure


def test_due_follows_the_interval(client, connected, fake):
    from app.db import SessionLocal

    client.put("/api/gmail/auto", json={**HDFC_ALERTS, "every": 15})
    with SessionLocal() as db:
        assert gauto.due(db)  # never checked
        gauto.check(db)
        last = gauto.get_state(db).last_check_at
        assert not gauto.due(db, (last + timedelta(minutes=10)).timestamp())
        assert gauto.due(db, (last + timedelta(minutes=15)).timestamp())
        gauto.save_settings(db, gauto.AutoSettings(**{**HDFC_ALERTS, "on": False}))
        assert not gauto.due(db, (datetime.now() + timedelta(days=1)).timestamp())


def test_bank_choice_all_some_or_none():
    from app.modules.gmail.auto import AutoSettings, template_ids

    every_bank = template_ids(AutoSettings(on=True))
    assert every_bank and AutoSettings().all_providers is True
    # saved before all_providers existed: a list means only those
    old = AutoSettings(**{"on": True, "providers": ["hdfc-bank"]})
    assert old.all_providers is False and 0 < len(template_ids(old)) < len(every_bank)
    # all unticked: nothing is searched
    assert template_ids(AutoSettings(on=True, all_providers=False, providers=[])) == []


def test_untick_all_is_kept(client):
    r = client.put("/api/gmail/auto", json={**HDFC_ALERTS, "providers": [], "all_providers": False}).json()
    assert (r["all_providers"], r["providers"]) == (False, [])
    assert client.get("/api/gmail/auto").json()["all_providers"] is False
    r = client.put("/api/gmail/auto", json={**HDFC_ALERTS, "providers": [], "all_providers": True}).json()
    assert r["all_providers"] is True


def test_your_own_searches(client, connected, fake):
    body = {**HDFC_ALERTS, "alerts": False, "all_providers": False, "providers": []}
    # dates are added by the check; blank and repeated lines are dropped
    bad = client.put("/api/gmail/auto", json={**body, "custom": ["from:swiggy.in after:2026/01/01"]})
    assert bad.status_code == 422
    got = client.put("/api/gmail/auto", json={**body, "custom": ["  from:swiggy.in   order ", "", "from:swiggy.in order"]})
    assert got.json()["custom"] == ["from:swiggy.in order"]
    # only the own search: banks unticked and no alerts / statements
    got = client.post("/api/gmail/auto/check").json()
    assert got["last_error"] is None and got["last_new"] == 1
    assert list(_inbox(client)) == ["m2"]
    assert all("after:" in q for q in fake.queries)
    # nothing at all to look for is reported
    client.put("/api/gmail/auto", json={**body, "custom": []})
    assert "Nothing to look for" in client.post("/api/gmail/auto/check").json()["last_error"]
