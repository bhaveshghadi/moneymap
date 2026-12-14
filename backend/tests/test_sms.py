"""Bank SMS sent by a phone into the Inbox (modules/sms). Made-up messages, numbers and people."""

from datetime import datetime

import pytest
from fastapi.testclient import TestClient

from .test_multi_user import _add_person, _signed_in

DEBIT = "Rs 450.00 debited from A/c XX4321 on 05-12-26 to VPA swiggy@icici. UPI Ref 123456789012. Not you? Call us."
CREDIT = "Your A/c XX4321 is credited with INR 80,000.00 on 01-Dec-26 by NEFT from ACME CORP."


@pytest.fixture(autouse=True)
def _fresh_rate_limit():
    from app.modules.sms import router

    router._recent.clear()


def _key(c: TestClient, name: str = "iPhone") -> str:
    r = c.post("/api/sms/keys", json={"name": name})
    assert r.status_code == 201, r.text
    return r.json()["key"]


def _send(c: TestClient, key: str, text: str, sender: str = "AD-TESTBK", **extra):
    return c.post(
        "/api/sms", json={"text": text, "sender": sender, **extra}, headers={"Authorization": f"Bearer {key}"}
    )


def test_keys_are_shown_once_and_can_be_removed(client):
    key = _key(client)
    listed = client.get("/api/sms/keys").json()
    assert [k["name"] for k in listed] == ["iPhone"] and "key" not in listed[0]
    assert listed[0]["hint"] == key[-4:] and listed[0]["last_used_at"] is None
    assert _send(client, key, DEBIT).status_code == 200
    assert client.get("/api/sms/keys").json()[0]["last_used_at"] is not None
    assert client.delete(f"/api/sms/keys/{listed[0]['id']}").status_code == 204
    assert _send(client, key, CREDIT).status_code == 401  # a removed key stops working


def test_wrong_or_missing_key_is_refused(client):
    _key(client)
    assert _send(client, "mm_sms_not-a-real-key", DEBIT).status_code == 401
    assert client.post("/api/sms", json={"text": DEBIT}).status_code == 401
    assert client.get("/api/inbox", params={"status": "all"}).json()["total"] == 0


def test_debit_and_credit_become_ready_to_check_inbox_items(client, bank):
    acct = client.post("/api/accounts", json={"name": "Savings", "type": "asset", "account_number": "XXXX4321",
                                              "opening_balance": 0}).json()  # fmt: skip
    key = _key(client)
    assert _send(client, key, DEBIT).json() == {"result": "new"}
    assert _send(client, key, CREDIT).json() == {"result": "new"}
    page = client.get("/api/inbox", params={"source": "sms"}).json()
    assert page["total"] == 2 and all(i["source"] == "sms" and i["is_alert"] for i in page["items"])
    assert client.get("/api/inbox", params={"source": "email"}).json()["total"] == 0
    by_text = {i["snippet"][:6]: i for i in page["items"]}
    debit = client.get(f"/api/inbox/{by_text['Rs 450']['id']}").json()
    s = debit["suggestion"]
    assert s["type"] == "withdrawal" and s["amount"] == 450_00 and s["account_id"] == acct["id"]
    assert s["date"] == "2026-12-05" and debit["from_addr"] == "AD-TESTBK"
    credit = client.get(f"/api/inbox/{by_text['Your A']['id']}").json()["suggestion"]
    assert credit["type"] == "deposit" and credit["amount"] == 80_000_00
    assert client.get("/api/transactions").json()["total"] == 0  # nothing saved by itself


def test_otp_messages_are_never_stored(client):
    key = _key(client)
    for text in (
        "123456 is your OTP for txn of Rs 2,500.00 at AMAZON on card XX9876. Valid for 5 mins. Do not share.",
        "Your one time password is 4821. It will be debited only after you confirm.",
        "Use verification code 99120 to sign in.",
    ):
        assert _send(client, key, text).json() == {"result": "dropped"}, text
    assert client.get("/api/inbox", params={"status": "all"}).json()["total"] == 0


def test_debit_alert_with_an_otp_footer_is_kept_with_codes_hidden(client):
    key = _key(client)
    text = "Rs 1,200.00 debited from A/c XX4321 at DMART on 05-12-26. Never share OTP 4455 with anyone."
    assert _send(client, key, text).json() == {"result": "new"}
    item = client.get("/api/inbox").json()["items"][0]
    detail = client.get(f"/api/inbox/{item['id']}").json()
    body = detail["body_text"]
    assert "4455" not in body and "••••" in body and "XX4321" in body
    assert detail["suggestion"]["merchant"] == "Dmart"  # not "A/c XX4321": that's your own account


def test_same_sms_twice_is_stored_once_and_non_transactions_are_ignored(client):
    key = _key(client)
    when = "2026-12-05T10:15:30+05:30"
    assert _send(client, key, DEBIT, received_at=when).json() == {"result": "new"}
    assert _send(client, key, DEBIT, received_at=when).json() == {"result": "duplicate"}
    assert _send(client, key, "Your e-statement for Nov is ready. Download the app!").json() == {"result": "ignored"}
    counts = client.get("/api/inbox/counts").json()
    assert counts["new"] == 1 and counts["ignored"] == 1


def test_inbox_says_when_it_looks_already_recorded(client, bank):
    client.post("/api/transactions", json={"type": "withdrawal", "date": "2026-12-04", "amount": 450_00,
                                           "description": "Swiggy", "source_id": bank["id"],
                                           "destination_name": "Swiggy"})  # fmt: skip
    key = _key(client)
    _send(client, key, DEBIT)
    item = client.get("/api/inbox").json()["items"][0]
    detail = client.get(f"/api/inbox/{item['id']}").json()
    assert [t["amount"] for t in detail["looks_recorded"]] == [450_00]


def test_a_key_only_reaches_its_own_person(client):
    _add_person("second")
    other = _signed_in("second")
    their_key = _key(other, "Their phone")
    assert _send(client, their_key, DEBIT).json() == {"result": "new"}
    assert client.get("/api/inbox", params={"status": "all"}).json()["total"] == 0  # not in mine
    assert other.get("/api/inbox").json()["total"] == 1
    assert client.get("/api/sms/keys").json() == []  # their keys aren't listed for me
    their_id = other.get("/api/sms/keys").json()[0]["id"]
    assert client.delete(f"/api/sms/keys/{their_id}").status_code == 404


def test_too_many_messages_in_a_minute(client, monkeypatch):
    from app.modules.sms import router

    monkeypatch.setattr(router, "PER_MINUTE", 2)
    key = _key(client)
    assert _send(client, key, DEBIT, sender="A").status_code == 200
    assert _send(client, key, DEBIT, sender="B").status_code == 200
    assert _send(client, key, DEBIT, sender="C").status_code == 429


def test_keys_need_sign_in(anon):
    assert anon.get("/api/sms/keys").status_code == 401
    assert anon.post("/api/sms/keys", json={"name": "x"}).status_code == 401


def _send_queue(c: TestClient, key: str, body: str):
    return c.post("/api/sms/batch", content=body.encode(), headers={"Authorization": f"Bearer {key}"})


def test_queue_file_from_the_phone_stores_each_sms_once_with_its_own_time(client):
    key = _key(client)
    queue = f"@@ 2026-12-05T09:15:00+05:30\n{DEBIT}\n@@ 2026-12-06T18:40:10+05:30\n{CREDIT}\n@@ 2026-12-06T18:41:00+05:30\nYour OTP is 482913. Do not share.\n"
    r = _send_queue(client, key, queue)
    assert r.status_code == 200 and r.json() == {"ok": True, "new": 2, "ignored": 0, "duplicate": 0, "dropped": 1}
    items = client.get("/api/inbox", params={"source": "sms"}).json()["items"]
    # stored in this server's time zone (IST in the container; CI runs in UTC)
    local = [
        datetime.fromisoformat(t).astimezone().strftime("%Y-%m-%dT%H:%M")
        for t in ("2026-12-05T09:15:00+05:30", "2026-12-06T18:40:10+05:30")
    ]
    assert sorted(i["sent_at"][:16] for i in items) == local
    # sent again (the reply was lost on the way): nothing new
    assert _send_queue(client, key, queue).json()["duplicate"] == 2
    # an empty file is fine (the Wi-Fi automation runs even with nothing waiting)
    assert _send_queue(client, key, "").json() == {"ok": True, "new": 0, "ignored": 0, "duplicate": 0, "dropped": 0}
    assert _send_queue(client, "mm_sms_wrong", queue).status_code == 401


def test_queue_file_parsing():
    from app.modules.sms.service import parse_queue

    got = parse_queue("Rs 5 debited\r\n@@ not-a-date\nline one\nline two\n@@\n\n@@ 2026-12-01T10:00:00\n  \n")
    assert [(w, t) for w, t in got] == [(None, "Rs 5 debited"), (None, "line one\nline two")]
