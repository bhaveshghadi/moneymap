"""Two-step sign-in, the HTTPS-only cookie, and the API list hidden from visitors."""
import sqlite3
import time

import pytest
from typer.testing import CliRunner

from app.cli import cli
from app.modules.auth import two_step

LOGIN = {"username": "tester", "password": "test-password"}


@pytest.fixture()
def clock(monkeypatch):
    """A clock the test moves: each code works once, so the next sign-in needs the next 30 seconds."""
    t = {"now": time.time()}
    monkeypatch.setattr(two_step.time, "time", lambda: t["now"])
    return t


def _code(secret, clock):
    clock["now"] += two_step.STEP
    return two_step.code_at(secret, int(clock["now"]) // two_step.STEP)


def _turn_on(client, clock):
    d = client.post("/api/auth/two-step/start", json={"password": LOGIN["password"]}).json()
    r = client.post("/api/auth/two-step/confirm", json={"code": _code(d["secret"], clock)})
    assert r.status_code == 200, r.text
    return d["secret"], r.json()["recovery_codes"]


def test_rfc_6238_codes():
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"  # the RFC's "12345678901234567890"
    for seconds, code in ((59, "287082"), (1111111109, "081804"), (20000000000, "353130")):
        assert two_step.code_at(secret, seconds // 30) == code


def test_set_up_and_sign_in(client, clock):
    assert client.get("/api/auth/two-step").json() == {"on": False, "recovery_left": 0}
    assert client.post("/api/auth/two-step/start", json={"password": "nope"}).status_code == 400
    d = client.post("/api/auth/two-step/start", json={"password": LOGIN["password"]}).json()
    assert d["uri"].startswith("otpauth://totp/MoneyMap%3Atester?secret=") and d["qr"].startswith("data:image/svg+xml")
    assert client.post("/api/auth/two-step/confirm", json={"code": "abc"}).status_code == 400
    assert client.get("/api/auth/two-step").json()["on"] is False  # nothing changes until a code is confirmed
    old = client.cookies.get("moneymap_session")
    code = _code(d["secret"], clock)
    codes = client.post("/api/auth/two-step/confirm", json={"code": f"{code[:3]} {code[3:]}"}).json()["recovery_codes"]
    assert len(set(codes)) == 8 and client.get("/api/auth/two-step").json() == {"on": True, "recovery_left": 8}
    client.cookies.set("moneymap_session", old)
    assert client.get("/api/auth/status").json()["authenticated"] is False  # other devices are signed out

    client.cookies.clear()
    r = client.post("/api/auth/login", json=LOGIN)
    assert r.status_code == 401 and r.json()["detail"]["code"] == "code_required" and not r.cookies
    assert client.post("/api/auth/login", json={**LOGIN, "code": code}).json()["detail"]["code"] == "wrong_code"  # used
    fresh = _code(d["secret"], clock)
    assert client.post("/api/auth/login", json={**LOGIN, "password": "x", "code": fresh}).status_code == 401
    assert client.post("/api/auth/login", json={**LOGIN, "code": fresh}).status_code == 200
    assert client.get("/api/accounts").status_code == 200


def test_the_secret_is_not_readable_in_the_file(client, clock):
    from app.core.users import users_db_path

    secret, codes = _turn_on(client, clock)
    con = sqlite3.connect(users_db_path())
    row = str(con.execute("SELECT totp_secret, totp_recovery FROM login").fetchone())
    con.close()
    assert secret not in row and codes[0] not in row


def test_recovery_code_works_once(client, clock):
    secret, codes = _turn_on(client, clock)
    client.cookies.clear()
    assert client.post("/api/auth/login", json={**LOGIN, "code": codes[0].upper()}).status_code == 200
    assert client.get("/api/auth/two-step").json()["recovery_left"] == 7
    assert client.post("/api/auth/login", json={**LOGIN, "code": codes[0]}).status_code == 401
    new = client.post("/api/auth/two-step/recovery-codes",
                      json={"password": LOGIN["password"], "code": _code(secret, clock)}).json()["recovery_codes"]
    assert client.post("/api/auth/login", json={**LOGIN, "code": codes[1]}).status_code == 401  # the older ones stopped
    assert client.post("/api/auth/login", json={**LOGIN, "code": new[0]}).status_code == 200


def test_wrong_codes_lock_and_the_password_does_not_reset_the_count(client, clock):
    secret, _ = _turn_on(client, clock)
    client.cookies.clear()
    for _ in range(5):
        assert client.post("/api/auth/login", json=LOGIN).status_code == 401
        assert client.post("/api/auth/login", json={**LOGIN, "code": "zzzzz-zzzzz"}).status_code == 401
    r = client.post("/api/auth/login", json={**LOGIN, "code": _code(secret, clock)})
    assert r.status_code == 429


def test_turn_off(client, clock):
    secret, _ = _turn_on(client, clock)
    off = "/api/auth/two-step/off"
    assert client.post(off, json={"password": "nope", "code": _code(secret, clock)}).status_code == 400
    assert client.post(off, json={"password": LOGIN["password"], "code": "zzzzz-zzzzz"}).status_code == 400
    assert client.post(off, json={"password": LOGIN["password"], "code": _code(secret, clock)}).status_code == 204
    client.cookies.clear()
    assert client.post("/api/auth/login", json=LOGIN).status_code == 200


def test_lost_phone_admin_and_cli(client, clock):
    from app.core.users import Login, users_session

    _turn_on(client, clock)
    assert client.patch("/api/users/1", json={"two_step": False}).status_code == 422  # not your own, without a code
    u = client.post("/api/users", json={"username": "asha"}).json()["user"]
    with users_session() as db:
        db.get(Login, u["id"]).totp_secret = two_step.store_secret(two_step.new_secret())
        db.commit()
    assert next(x for x in client.get("/api/users").json() if x["id"] == u["id"])["two_step"] is True
    assert client.patch(f"/api/users/{u['id']}", json={"two_step": True}).status_code == 422
    assert client.patch(f"/api/users/{u['id']}", json={"two_step": False}).json()["two_step"] is False
    assert CliRunner().invoke(cli, ["two-step-off", "tester"]).exit_code == 0
    client.cookies.clear()
    assert client.post("/api/auth/login", json=LOGIN).status_code == 200
    assert CliRunner().invoke(cli, ["two-step-off", "ghost"]).exit_code == 1


def test_an_older_logins_file_gets_the_new_columns(client):
    from sqlalchemy import text

    from app.core.users import dispose_users_engine, users_db_path, users_engine

    with users_engine().begin() as c:
        for col in ("totp_secret", "totp_pending", "totp_last_step", "totp_recovery"):
            c.execute(text(f"ALTER TABLE login DROP COLUMN {col}"))
        c.execute(text("PRAGMA user_version = 1"))
    dispose_users_engine()
    assert client.get("/api/auth/two-step").json() == {"on": False, "recovery_left": 0}
    assert client.post("/api/auth/login", json=LOGIN).status_code == 200
    assert users_db_path().exists()


def test_cookie_is_https_only_when_the_browser_uses_https(client):
    plain = client.post("/api/auth/login", json=LOGIN).headers["set-cookie"]
    secure = client.post("/api/auth/login", json=LOGIN, headers={"x-forwarded-proto": "https"}).headers["set-cookie"]
    assert "secure" not in plain.lower() and "; secure" in secure.lower()


def test_api_list_needs_a_sign_in(client):
    assert client.get("/api/docs").status_code == 200 and "/api/accounts" in client.get("/api/openapi.json").text
    client.cookies.clear()
    assert client.get("/api/docs").status_code == 401 and client.get("/api/openapi.json").status_code == 401
