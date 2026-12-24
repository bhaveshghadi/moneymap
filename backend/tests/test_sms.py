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


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        (
            "ICICI Bank Acct XX321 debited for Rs 250.00 on 13-Dec-26; SWIGGY credited. UPI:534212345678. "
            "Call 18001234 for dispute. SMS BLOCK 321 to 9200000000.",
            ("withdrawal", 25_000, "2026-12-13", "Swiggy", "321"),
        ),
        (
            "INR 410.00 debited A/c no. XX4321 13-12-26 10:00:00 UPI/P2M/123456789/ZOMATO LTD Not you? SMS BLOCKUPI",
            ("withdrawal", 41_000, "2026-12-13", "Zomato Ltd", "4321"),
        ),
        (
            "INR 1,299.00 spent using ICICI Bank Card XX3003 on 13-Dec-26 on AMAZON PAY IN. Avl Limit: INR 50,000.00.",
            ("withdrawal", 129_900, "2026-12-13", "Amazon Pay In", "3003"),
        ),
        (
            "Dear UPI user A/C X4321 debited by 250.0 on date 13Dec26 trf to SWIGGY Refno 123456789. -SBI",
            ("withdrawal", 25_000, "2026-12-14", "Swiggy", "4321"),
        ),
    ],
)
def test_sms_wordings(text, expected):
    from app.modules.gmail.alerts import parse_alert

    s = parse_alert(None, text, datetime(2026, 12, 14, 9))
    assert (s.type, s.amount, s.date.isoformat(), s.merchant, s.account_last4) == expected


@pytest.mark.parametrize(
    ("paid", "merchant", "via"),
    [
        ("RAVI KUMAR S from UPI App", "Ravi Kumar S", "UPI App"),
        ("SHREE GANESH FRUIT AND VEGETABLE MART PUNE from UPI App", "Shree Ganesh Fruit And Vegetable Mart Pune", "UPI App"),
        ("RAVI KUMAR S from Google Pay", "Ravi Kumar S", "Google Pay"),
        ("RAVI KUMAR S", "Ravi Kumar S", None),
        ("RAVI KUMAR S from A/c XX321", "Ravi Kumar S", None),
    ],
)  # fmt: skip
def test_sms_paid_from_an_app(paid, merchant, via):
    """The payee stays clean (rules and suggestions match on it); what it was paid from comes separately."""
    from app.modules.gmail.alerts import parse_alert

    text = (f"ICICI Bank Savings Account XX321 is debited for Rs 600.00 on 24-Dec-26 at 10:20:30 for payment to {paid}. "
            "UPI Ref. No.: 123456789012. Call 18001234 for dispute.")  # fmt: skip
    s = parse_alert(None, text, datetime(2026, 12, 24, 11))
    assert (s.type, s.amount, s.merchant, s.via, s.account_last4) == ("withdrawal", 60_000, merchant, via, "321")


def test_sms_with_only_three_digits_finds_the_account(client, bank):
    from app.db import SessionLocal
    from app.modules.gmail.accounts import AccountFinder

    acct = client.post("/api/accounts", json={"name": "Savings", "type": "asset", "account_number": "XXXX4321",
                                              "opening_balance": 0}).json()  # fmt: skip
    card = {"name": "Amazon Pay", "last4": "3003", "statement_day": 12, "due_mode": "days_after", "due_value": 20,
            "linked_cards": [{"last4": "8007"}]}  # fmt: skip
    card_acct = client.post("/api/cards", json=card).json()["id"]
    db = SessionLocal()
    try:
        finder = AccountFinder(db)
        assert finder.by_last4("321") == acct["id"]
        assert finder.by_last4("003") == card_acct
        assert finder.by_last4("007") == card_acct  # a linked card
        assert finder.by_last4("999") is None
    finally:
        db.close()
    key = _key(client)
    _send(client, key, "ICICI Bank Acct XX321 debited for Rs 250.00 on 13-Dec-26; SWIGGY credited. UPI:5342123.")
    (item,) = client.get("/api/inbox", params={"source": "sms"}).json()["items"]
    s = client.get(f"/api/inbox/{item['id']}").json()["suggestion"]
    assert (s["account_last4"], s["account_id"], s["merchant"]) == ("321", acct["id"], "Swiggy")


CARD_ALERT = (
    "Dear Customer, Your ICICI Bank Credit Card XX3003 has been used for a transaction of INR 986.37 on "
    "Dec 14, 2026 at 07:10:33. Info: {}. The Available Credit Limit on your card is INR 82,360.69."
)


@pytest.mark.parametrize(
    ("info", "merchant"),
    [("ZOMATO", "Zomato"), ("RAZ*Swiggy", "RAZ*Swiggy"), ("FlipkartMinutes", "FlipkartMinutes"),
     ("UPI-670500578473-Oberoi M", "Oberoi M"), ("SWIGGY PVT LTD FOOD1", "Swiggy Pvt Ltd Food1")],
)  # fmt: skip
def test_card_alert_info_is_the_merchant(info, merchant):
    from app.modules.gmail.alerts import parse_alert

    s = parse_alert("Transaction alert", CARD_ALERT.format(info), datetime(2026, 12, 14))
    assert (s.merchant, s.account_last4, s.amount) == (merchant, "3003", 98_637)


def test_card_payment_received_has_the_cards_last_digits_and_no_merchant():
    from app.modules.gmail.alerts import parse_alert

    text = ("Dear Customer, Dec 05,2026 Greetings from ICICI Bank! We have received payment of INR 44,438.45 on "
            "your ICICI Bank Credit Card account 4315 XXXX XXXX 3003 on 05-Dec-2026. Looking forward to more "
            "opportunities to be of service to you.")  # fmt: skip
    s = parse_alert("Payment received", text, datetime(2026, 12, 6))
    assert (s.type, s.amount, s.account_last4, s.merchant) == ("deposit", 4_443_845, "3003", None)


def test_same_amount_to_someone_else_is_not_already_recorded(client, bank):
    from .helpers import spend

    acct = client.post("/api/accounts", json={"name": "Savings", "type": "asset", "account_number": "XXXX4321",
                                              "opening_balance": 100_000}).json()  # fmt: skip
    key = _key(client)
    _send(client, key, "ICICI Bank Acct XX321 debited for Rs 50.00 on 14-Dec-26; Oberoi Mall credited. UPI:5342.")
    (item,) = client.get("/api/inbox", params={"source": "sms"}).json()["items"]

    def recorded():
        return [t["id"] for t in client.get(f"/api/inbox/{item['id']}").json()["looks_recorded"]]

    other = {"date": "2026-12-14", "source_id": acct["id"]}
    spend(client, acct, 5_000, payee="Chai Point", desc="Tea", **other)
    assert recorded() == []  # same amount, same day, someone else
    by_hand = spend(client, acct, 5_000, payee="Dining", desc="Snacks", **other)  # a stand-in: can't tell
    same = spend(client, acct, 5_000, payee="OBEROI MALL MUMBAI", desc="UPI", **other)
    assert set(recorded()) == {by_hand["id"], same["id"]}


def test_names_differ():
    from app.modules.transactions.names import names_differ

    assert names_differ("Chai Point", "Oberoi Mall")
    assert not names_differ("Oberoi M", "OBEROI MALL MUMBAI")  # cut off
    assert not names_differ("Fashnear Technologies Pri", "FASHNEAR TECHNOLOGIES PRIVATE LIMITED")
    assert not names_differ("Akeel Ahmad", "UPI/AKEEL AHMAD/akeel@okaxis/rent")
    assert not names_differ(None, "Swiggy") and not names_differ("UPI 12345", "Swiggy")  # one side unknown


def test_sms_and_email_for_different_payees_are_not_twins(client):
    key = _key(client)
    _send(client, key, "ICICI Bank Acct XX321 debited for Rs 250.00 on 14-Dec-26; SWIGGY credited. UPI:1.",
          received_at="2026-12-14T10:00:00+05:30")  # fmt: skip
    _send(client, key, "ICICI Bank Acct XX321 debited for Rs 250.00 on 14-Dec-26; ZOMATO credited. UPI:2.",
          received_at="2026-12-14T10:05:00+05:30")  # fmt: skip
    from app.db import SessionLocal
    from app.modules.gmail.models import GmailMessage
    from app.modules.gmail.twins import find_twin

    db = SessionLocal()
    try:
        sms = list(db.query(GmailMessage))
        email = GmailMessage(id="e1", source="email", status="new", sent_at=sms[0].sent_at, subject="Alert",
                             body_text="Rs 250.00 debited from A/c XX4321 on 14-12-26 to VPA zomato@icici.")  # fmt: skip
        db.add(email)
        db.flush()
        twin = find_twin(db, email)
        assert twin is not None and "ZOMATO" in twin.body_text  # the Zomato SMS, not the Swiggy one
    finally:
        db.rollback()
        db.close()


def test_inbox_filter_by_account_and_card(client, bank):
    """Bank account, card, all of a kind, or nothing found; the counts follow the other filters."""
    savings = client.post("/api/accounts", json={"name": "Savings", "type": "asset", "account_number": "XXXX4321",
                                                 "opening_balance": 0}).json()  # fmt: skip
    r = client.post("/api/cards", json={"name": "Blue Card", "last4": "9876", "credit_limit": 1_00_000_00,
                                        "statement_day": 5, "due_mode": "days_after", "due_days": 20})  # fmt: skip
    assert r.status_code == 201, r.text
    key = _key(client)
    _send(client, key, DEBIT)
    _send(client, key, CREDIT)
    _send(client, key, "Rs 999.00 spent on Card XX9876 at DMART on 06-12-26.")
    _send(client, key, "Rs 75.00 debited from A/c XX1111 at CAFE on 07-12-26.")

    def get(**kw):
        return client.get("/api/inbox", params=kw).json()

    p = get()
    assert p["total"] == 4 and p["no_account"] == 1
    assert [(a["name"], a["card"], a["count"]) for a in p["accounts"]] == [
        ("Savings", False, 2),
        ("Blue Card", True, 1),
    ]
    card = p["accounts"][1]["id"]
    assert get(account=savings["id"])["total"] == get(account="bank")["total"] == 2
    one = get(account=card)
    assert one["total"] == 1 and one["items"][0]["accounts"][0]["name"] == "Blue Card"
    assert len(one["accounts"]) == 2 and one["no_account"] == 1  # the other choices stay on offer
    assert get(account="card")["total"] == 1
    none = get(account="none")["items"]
    assert [(i["accounts"], i["unmatched_last4"]) for i in none] == [([], "1111")]
    assert get(account="bank", limit=1, offset=1)["total"] == 2
    assert get(account=card, source="email")["accounts"] == [
        {"id": card, "name": "Blue Card", "card": True, "count": 0}
    ]
    assert client.get("/api/inbox", params={"account": "x"}).status_code == 422

    # recorded in another account than its digits say: the transaction's account counts
    item = none[0]["id"]
    r = client.post("/api/transactions", json={"type": "withdrawal", "date": "2026-12-07", "amount": 75_00,
                                               "description": "Cafe", "source_id": bank["id"],
                                               "gmail_message_id": item})  # fmt: skip
    assert r.status_code == 201, r.text
    assert [i["id"] for i in get(account=bank["id"], status="handled")["items"]] == [item]
    assert get(account="none", status="all")["total"] == 0
