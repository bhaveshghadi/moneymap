"""Automatic Gmail check: every few minutes, new bank emails go into the Inbox by themselves.

Google only pushes new mail to an address on the internet, so MoneyMap asks Gmail instead: the same
searches as the Fetch dialog (alerts, and statements if you want), limited to mail since the last
check (with 10 minutes of overlap). Nothing becomes a transaction by itself — emails wait in the Inbox.

Settings and the last result live in the person's own database (Setting rows), so each person's
check runs with their own Gmail accounts.
"""

import json
import logging
import threading
import time
from datetime import date, datetime

from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ...core.once import _lock
from ..auth.models import Setting
from . import client as gclient
from . import fetch as gfetch
from .alerts import parse_alert
from .models import GmailMessage, GmailRun
from .twins import set_aside_if_twin

log = logging.getLogger("moneymap.gmail.auto")

SETTINGS_KEY = "gmail.auto"
STATE_KEY = "gmail.auto.state"
OVERLAP = 600  # seconds looked at again each time, so mail that arrives during a check isn't missed
FIRST_LOOK_BACK = 86400  # the first check after switching on looks at the last day
STATEMENT_KINDS = {"bank_statement", "credit_card_statement", "loan_statement", "mf_statement"}


class AutoSettings(BaseModel):
    on: bool = False
    every: int = Field(default=5, description="minutes between checks: 5, 15 or 30")
    alerts: bool = True
    statements: bool = False
    providers: list[str] = []  # bank / card ids from the pack, used when all_providers is off
    all_providers: bool | None = None  # every bank and card; None (saved before it existed) = providers empty
    custom: list[str] = []  # your own Gmail searches, one per entry, without dates

    @model_validator(mode="after")
    def _all(self) -> "AutoSettings":
        if self.all_providers is None:
            self.all_providers = not self.providers
        return self


class AutoState(BaseModel):
    checked_to: float | None = None  # unix time the last good check started at
    last_check_at: datetime | None = None
    last_new: int = 0
    last_error: str | None = None


def _load(db: Session, key: str, model):
    row = db.get(Setting, key)
    if row is not None:
        try:
            return model(**json.loads(row.value))
        except (ValueError, TypeError):
            pass
    return model()


def _save(db: Session, key: str, value: BaseModel) -> None:
    row = db.get(Setting, key) or Setting(key=key, value="")
    row.value = value.model_dump_json()
    db.add(row)


def get_settings(db: Session) -> AutoSettings:
    return _load(db, SETTINGS_KEY, AutoSettings)


def get_state(db: Session) -> AutoState:
    return _load(db, STATE_KEY, AutoState)


def save_settings(db: Session, s: AutoSettings) -> AutoSettings:
    was = get_settings(db)
    _save(db, SETTINGS_KEY, s)
    if s.on and not was.on:  # switched on: start from a day back, and check soon
        st = get_state(db)
        st.checked_to, st.last_check_at, st.last_error = None, None, None
        _save(db, STATE_KEY, st)
    db.commit()
    return s


def template_ids(s: AutoSettings) -> list[str]:
    kinds = ({"transaction_alert"} if s.alerts else set()) | (STATEMENT_KINDS if s.statements else set())
    chosen = set(s.providers)
    return [
        t["id"]
        for t in gfetch.templates()
        if t["doc_type"] in kinds and (s.all_providers or t["provider_id"] in chosen)
    ]


def due(db: Session, now: float | None = None) -> bool:
    s = get_settings(db)
    if not s.on:
        return False
    st = get_state(db)
    if st.last_check_at is None:
        return True
    now = time.time() if now is None else now
    return now - st.last_check_at.timestamp() >= s.every * 60 - 5


def check(db: Session, uid: int | None = None) -> AutoState:
    """One check now, for the signed-in person (or `uid` in the background). Never raises: a problem is
    kept in the state (shown in Settings and the Inbox) and the window isn't moved on, so the next
    check looks again."""
    from ...db import current_uid

    with _lock(f"{uid if uid is not None else current_uid()}:gmail-fetch"):  # not alongside a manual fetch
        started = time.time()
        st = get_state(db)
        try:
            new = _check(db, st, started)
        except Exception as e:  # noqa: BLE001 — any failure is reported, the loop goes on
            db.rollback()
            st = get_state(db)
            st.last_error = str(e) if isinstance(e, gclient.GmailError) else f"Unexpected error: {e}"
            if not isinstance(e, gclient.GmailError):
                log.exception("automatic Gmail check failed")
        else:
            st.checked_to, st.last_new, st.last_error = started, new, None
        st.last_check_at = datetime.now().astimezone().replace(microsecond=0)  # with its offset, for the browser
        _save(db, STATE_KEY, st)
        db.commit()
        return st


def _check(db: Session, st: AutoState, started: float) -> int:
    s = get_settings(db)
    boxes = gclient.connected_mailboxes(db)
    if not boxes:
        raise gclient.GmailError("No Gmail account is connected. Connect one in Settings.")
    tids = template_ids(s)
    if not tids and not s.custom:
        raise gclient.GmailError(
            "Nothing to look for: choose alerts and / or statements and at least one bank or card,"
            " or add your own search, in Settings."
        )
    after = int((st.checked_to or started - FIRST_LOOK_BACK) - OVERLAP)
    queries = gfetch.build_queries(tids, s.custom, window=[f"after:{after}"])
    known = set(db.scalars(select(GmailMessage.id)))
    known_rfc = set(db.scalars(select(GmailMessage.rfc_id).where(GmailMessage.rfc_id.is_not(None))))
    run: GmailRun | None = None
    try:
        for box in boxes:
            api = gclient.api_for(db, box)
            for q in queries:
                for mid in api.list_ids(q["query"]):
                    if mid in known:
                        continue
                    known.add(mid)
                    head = api.get_message(mid, "metadata").get("payload", {})
                    rfc = (gfetch._header(head, "Message-ID") or gfetch._header(head, "Message-Id") or "").strip()
                    if rfc and rfc[:255] in known_rfc:  # the same email in another Gmail account
                        continue
                    if rfc:
                        known_rfc.add(rfc[:255])
                    if run is None:
                        run = _new_run(db, after, boxes, queries)
                    try:
                        n, b = gfetch.store_message(db, api, mid, q, run, box.id)
                        db.flush()
                        m = db.get(GmailMessage, mid)
                        if m.doc_type == "transaction_alert" and parse_alert(m.subject, m.body_text, m.sent_at) is None:
                            m.status = "ignored"  # matched an alert search but isn't one we can read
                        set_aside_if_twin(db, m)
                        run.message_count += 1
                        run.attachment_count += n
                        run.bytes_downloaded += b
                        db.commit()
                    except IntegrityError:  # stored meanwhile by a fetch you started
                        db.rollback()
    except Exception as e:
        if run is not None:  # keep what was stored; the run says what went wrong
            db.rollback()
            run.status, run.error = "error", str(e)
            run.finished_at = datetime.now()
            db.commit()
        raise
    if run is None:
        return 0
    run.status = "done"
    run.new_count = run.matched_count = run.message_count
    run.progress = f"Automatic check: {run.message_count} new email(s)"
    run.finished_at = datetime.now()
    for box in boxes:
        if box.last_fetch_to is None or box.last_fetch_to < date.today():
            box.last_fetch_to = date.today()
    db.commit()
    return run.message_count


def _new_run(db: Session, after: int, boxes: list, queries: list[dict]) -> GmailRun:
    run = GmailRun(
        status="running",
        date_from=date.fromtimestamp(after),
        date_to=date.today(),
        mailbox_ids=[b.id for b in boxes],
        queries=queries,
        pending_ids=[],
        found=[],
        progress="Automatic check",
        started_at=datetime.now(),
    )
    db.add(run)
    db.commit()
    return run


# ---------------------------------------------------------------- background loop


def start_auto_checks() -> threading.Event | None:
    """Once a minute, run the check for everyone whose turn it is."""
    from ...config import get_settings as app_settings

    if not app_settings().gmail_auto:
        return None
    from ...core.users import all_user_ids
    from ...db import SessionLocal, as_user

    stop = threading.Event()

    def loop() -> None:
        while not stop.wait(60):
            for uid in all_user_ids():
                try:
                    with as_user(uid), SessionLocal() as db:
                        if due(db):
                            check(db, uid)
                except Exception:
                    log.exception("automatic Gmail check crashed for user %s", uid)

    threading.Thread(target=loop, name="gmail-auto", daemon=True).start()
    return stop
