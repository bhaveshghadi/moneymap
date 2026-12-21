import re
from datetime import datetime, timedelta

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ...core.once import one_at_a_time
from ...db import get_db
from ..auth.security import current_user
from . import auto as gauto
from . import client as gclient
from . import fetch as gfetch
from .models import GmailMessage, GmailRun
from .schemas import (
    GmailAutoIn,
    GmailAutoOut,
    GmailConnectIn,
    GmailConnectOut,
    GmailDisconnectIn,
    GmailEstimateIn,
    GmailMailboxOut,
    GmailPasteIn,
    GmailProvider,
    GmailRunOut,
    GmailStartIn,
    GmailStatus,
)

router = APIRouter(prefix="/gmail", tags=["gmail"], dependencies=[Depends(current_user)])


def _bad(e: Exception) -> HTTPException:
    return HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e))


@router.get("/status", response_model=GmailStatus)
def gmail_status(db: Session = Depends(get_db)) -> GmailStatus:
    acct = gclient.account(db)
    env_error = None
    try:
        from_env = gclient.env_client() is not None
    except gclient.GmailError as e:
        from_env, env_error = False, f"MONEYMAP_GOOGLE_CLIENT_JSON: {e}"
    counts = dict(
        db.execute(select(GmailMessage.mailbox_id, func.count()).group_by(GmailMessage.mailbox_id)).all()  # type: ignore[arg-type]
    )
    boxes = [
        GmailMailboxOut(
            id=m.id,
            email=m.email,
            connected=bool(m.token),
            connected_at=m.connected_at.isoformat(timespec="seconds") if m.connected_at else None,
            last_fetch_to=m.last_fetch_to,
            emails=counts.get(m.id, 0),
        )
        for m in gclient.mailboxes(db)
    ]
    live = [b for b in boxes if b.connected]
    fetched = [b.last_fetch_to for b in live]
    return GmailStatus(
        client_configured=acct is not None,
        client_from_env=from_env,
        client_env_error=env_error,
        client_id_hint=(acct.client_id[:12] + "…") if acct else None,
        connected=bool(acct and live),
        email=live[0].email if live else None,
        connected_at=live[0].connected_at if live else None,
        last_fetch_to=min(fetched) if fetched and all(fetched) else None,  # type: ignore[type-var]
        mailboxes=boxes,
        consent_threshold_mb=gfetch.consent_threshold() // 1_000_000,
    )


@router.post("/connect", response_model=GmailConnectOut)
def connect(body: GmailConnectIn, db: Session = Depends(get_db)) -> GmailConnectOut:
    try:
        return GmailConnectOut(**gclient.start_consent(db, body.origin))
    except gclient.GmailError as e:
        raise _bad(e) from None


@router.get("/callback", include_in_schema=False)
def callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
) -> RedirectResponse:
    """Google redirects the browser here (loopback) after consent — back to the setup page
    when connecting from there."""
    from ..guide.service import setup_pending

    page = "/welcome?step=gmail&" if setup_pending(db) else "/settings?"
    if error:
        return RedirectResponse(f"{page}gmail=error&reason={error}", status_code=302)
    try:
        if not code or not state:
            raise gclient.GmailError("missing_code")
        gclient.finish_consent(db, code, state)
    except gclient.GmailError as e:
        from urllib.parse import quote

        return RedirectResponse(f"{page}gmail=error&reason={quote(str(e))}", status_code=302)
    return RedirectResponse(f"{page}gmail=connected", status_code=302)


@router.post("/callback-url", response_model=GmailStatus)
def paste_callback(body: GmailPasteIn, db: Session = Depends(get_db)) -> GmailStatus:
    """For browsers on another device: paste the URL Google redirected to."""
    try:
        code, state = gclient.code_from_url(body.url)
        gclient.finish_consent(db, code, state)
    except gclient.GmailError as e:
        raise _bad(e) from None
    return gmail_status(db)


@router.post("/disconnect", response_model=GmailStatus)
def disconnect(
    body: GmailDisconnectIn = Body(default=GmailDisconnectIn()), db: Session = Depends(get_db)
) -> GmailStatus:
    """Disconnect one Gmail account (or all). Its fetched emails stay in the Inbox."""
    gclient.disconnect(db, body.mailbox_id)
    return gmail_status(db)


@router.delete("/mailboxes/{mailbox_id}", response_model=GmailStatus)
def remove_mailbox(mailbox_id: int, db: Session = Depends(get_db)) -> GmailStatus:
    """Take a disconnected account off the list. Its fetched emails stay in the Inbox."""
    try:
        gclient.remove_mailbox(db, mailbox_id)
    except gclient.GmailError as e:
        raise _bad(e) from None
    return gmail_status(db)


@router.get("/providers", response_model=list[GmailProvider])
def providers() -> list[dict]:
    """Bank/card statement and transaction-alert query templates from the India pack."""
    return gfetch.provider_options()


# ---------- runs ----------


def run_out(run: GmailRun) -> GmailRunOut:
    out = GmailRunOut.model_validate(run)
    out.bytes_human = gfetch.human_bytes(run.bytes_estimated)
    out.consent_required = run.bytes_estimated > gfetch.consent_threshold()
    return out


@router.post("/estimate", response_model=GmailRunOut)
@one_at_a_time("gmail-fetch")
def estimate(body: GmailEstimateIn, db: Session = Depends(get_db)) -> GmailRunOut:
    """Step 1: count matching emails and estimate download size. Downloads nothing."""
    try:
        return run_out(
            gfetch.estimate(db, body.template_ids, body.custom, body.date_from, body.date_to, body.mailbox_ids)
        )
    except gclient.GmailError as e:
        raise _bad(e) from None


@router.post("/runs/{run_id}/start", response_model=GmailRunOut)
@one_at_a_time("gmail-fetch")
def start(run_id: int, body: GmailStartIn, db: Session = Depends(get_db)) -> GmailRunOut:
    """Step 2: download the new emails + attachments in the background."""
    run = _run(db, run_id)
    try:
        gfetch.start_fetch(db, run, body.consent, body.ids)
    except gclient.GmailError as e:
        raise _bad(e) from None
    db.refresh(run)
    return run_out(run)


@router.get("/runs/{run_id}", response_model=GmailRunOut)
def get_run(run_id: int, db: Session = Depends(get_db)) -> GmailRunOut:
    return run_out(_run(db, run_id))


@router.post("/runs/{run_id}/cancel", response_model=GmailRunOut)
def cancel(run_id: int, db: Session = Depends(get_db)) -> GmailRunOut:
    run = _run(db, run_id)
    if run.status == "running":
        run.status = "cancelling"
    elif run.status == "estimated":
        run.status = "cancelled"
    db.commit()
    return run_out(run)


@router.get("/runs", response_model=list[GmailRunOut])
def list_runs(limit: int = Query(default=10, ge=1, le=50), db: Session = Depends(get_db)) -> list[GmailRunOut]:
    rows = db.scalars(select(GmailRun).where(GmailRun.status != "estimated").order_by(GmailRun.id.desc()).limit(limit))
    return [run_out(r) for r in rows]


def _run(db: Session, run_id: int) -> GmailRun:
    run = db.get(GmailRun, run_id)
    if run is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Fetch not found")
    return run


# ---------- automatic check ----------


def _auto_out(db: Session) -> GmailAutoOut:
    s, st = gauto.get_settings(db), gauto.get_state(db)
    nxt = None
    if s.on:
        nxt = st.last_check_at + timedelta(minutes=s.every) if st.last_check_at else datetime.now().astimezone()
    return GmailAutoOut(
        **s.model_dump(),
        **st.model_dump(exclude={"checked_to"}),
        connected=bool(gclient.connected_mailboxes(db)),
        next_check_at=nxt.replace(microsecond=0) if nxt else None,
    )


@router.get("/auto", response_model=GmailAutoOut)
def auto_status(db: Session = Depends(get_db)) -> GmailAutoOut:
    """Automatic check: your choices and how the last check went."""
    return _auto_out(db)


@router.put("/auto", response_model=GmailAutoOut)
def auto_save(body: GmailAutoIn, db: Session = Depends(get_db)) -> GmailAutoOut:
    for line in body.custom:
        if re.search(r"\b(after|before|older_than|newer_than):", line):
            raise HTTPException(422, f"Leave dates out of your searches (each check adds them): {line}")
    gauto.save_settings(db, gauto.AutoSettings(**body.model_dump()))
    return _auto_out(db)


@router.post("/auto/check", response_model=GmailAutoOut)
def auto_check_now(db: Session = Depends(get_db)) -> GmailAutoOut:
    """Check now (also when automatic checks are off). Problems come back in last_error."""
    gauto.check(db)
    return _auto_out(db)
