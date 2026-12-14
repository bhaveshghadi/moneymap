"""SMS from your phone: keys you manage (signed in) and the address the phone posts to (with a key)."""

import logging
import threading
import time
from collections import defaultdict, deque
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from ...core.schemas import ORM
from ...core.users import Login, SmsKey, users_session
from ...db import SessionLocal, as_user
from ..auth.security import current_user
from .service import MAX_TEXT, key_hash, new_key, parse_queue, receive

log = logging.getLogger("moneymap.sms")

keys_router = APIRouter(prefix="/sms/keys", tags=["sms"])
receive_router = APIRouter(prefix="/sms", tags=["sms"])

PER_MINUTE = 30  # requests one key may make in a minute (a queue file counts once)
MAX_BATCH_BYTES = 512 * 1024
MAX_BATCH_ITEMS = 500
MAX_KEYS = 10


class SmsKeyIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)


class SmsKeyOut(ORM):
    id: int
    name: str
    hint: str
    created_at: datetime
    last_used_at: datetime | None


class SmsKeyCreated(SmsKeyOut):
    key: str  # shown once


class SmsIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT)
    sender: str = Field(default="", max_length=100)
    received_at: datetime | None = None  # when the phone got it; default: now


class SmsOut(BaseModel):
    result: str  # new | ignored | duplicate | dropped


def _now() -> datetime:
    return datetime.now(UTC).replace(tzinfo=None)


@keys_router.get("", response_model=list[SmsKeyOut])
def list_keys(me: Login = Depends(current_user)) -> list[SmsKey]:
    with users_session() as db:
        return list(db.scalars(select(SmsKey).where(SmsKey.user_id == me.id).order_by(SmsKey.id)))


@keys_router.post("", response_model=SmsKeyCreated, status_code=201)
def create_key(body: SmsKeyIn, me: Login = Depends(current_user)) -> SmsKeyCreated:
    key = new_key()
    with users_session() as db:
        if len(list(db.scalars(select(SmsKey.id).where(SmsKey.user_id == me.id)))) >= MAX_KEYS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"Up to {MAX_KEYS} keys — remove one first.")
        k = SmsKey(user_id=me.id, name=body.name.strip(), key_hash=key_hash(key), hint=key[-4:], created_at=_now())
        db.add(k)
        db.commit()
        out = SmsKeyOut.model_validate(k)
    return SmsKeyCreated(**out.model_dump(), key=key)


@keys_router.delete("/{key_id}", status_code=204)
def delete_key(key_id: int, me: Login = Depends(current_user)) -> None:
    with users_session() as db:
        k = db.get(SmsKey, key_id)
        if k is None or k.user_id != me.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Key not found")
        db.delete(k)
        db.commit()


_recent: dict[int, deque[float]] = defaultdict(deque)
_recent_lock = threading.Lock()


def _too_many(key_id: int) -> bool:
    now = time.monotonic()
    with _recent_lock:
        q = _recent[key_id]
        while q and now - q[0] > 60:
            q.popleft()
        if len(q) >= PER_MINUTE:
            return True
        q.append(now)
        return False


def _client(request: Request) -> str:
    """The phone's address as the proxy saw it (Next forwards it)."""
    fwd = request.headers.get("x-forwarded-for", "")
    return fwd.split(",")[0].strip() or (request.client.host if request.client else "?")


def _unauthorised(request: Request, why: str) -> HTTPException:
    log.warning("SMS refused from %s: %s", _client(request), why)
    return HTTPException(status.HTTP_401_UNAUTHORIZED, "Unknown key", headers={"WWW-Authenticate": "Bearer"})


def _key_owner(request: Request, authorization: str) -> tuple[str, int]:
    """(the key's name, its person's id) for `Authorization: Bearer <key>`; 401 / 429 otherwise."""
    scheme, _, key = authorization.partition(" ")
    if scheme.lower() != "bearer" or not key.strip():
        raise _unauthorised(request, "no 'Authorization: Bearer <key>' header")
    with users_session() as udb:
        k = udb.scalar(select(SmsKey).where(SmsKey.key_hash == key_hash(key)))
        login = udb.get(Login, k.user_id) if k is not None else None
        if k is None or login is None or login.disabled:
            raise _unauthorised(request, "unknown or removed key")
        if _too_many(k.id):
            log.warning("SMS refused from %s: key %r over %d a minute", _client(request), k.name, PER_MINUTE)
            raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many messages — try again in a minute")
        k.last_used_at = _now()
        udb.commit()
        return k.name, login.id


def _store(uid: int, items: list[tuple[datetime | None, str]], sender: str = "") -> list[str]:
    with as_user(uid):
        db = SessionLocal()
        try:
            results = [receive(db, sender, text, when).result for when, text in items]
            db.commit()
        finally:
            db.close()
    return results


@receive_router.post("", response_model=SmsOut)
def receive_sms(request: Request, body: SmsIn, authorization: str = Header(default="")) -> SmsOut:
    """A phone sends one SMS here with `Authorization: Bearer <key>`. No sign-in: the key says whose it is."""
    name, uid = _key_owner(request, authorization)
    result = _store(uid, [(body.received_at, body.text)], body.sender)[0]
    # never the message or the key: only what happened to it
    log.info("SMS from %s via key %r: %s (%d characters)", _client(request), name, result, len(body.text))
    return SmsOut(result=result)


class SmsBatchOut(BaseModel):
    ok: bool = True  # the phone's Shortcut empties its queue file only when it sees "ok":true
    new: int = 0
    ignored: int = 0
    duplicate: int = 0
    dropped: int = 0


@receive_router.post("/batch", response_model=SmsBatchOut)
async def receive_batch(request: Request, authorization: str = Header(default="")) -> SmsBatchOut:
    """A phone's whole queue file (SMS saved while the server was out of reach) as the raw body. Each item keeps
    the time it arrived, so sending the file again stores nothing twice. An empty file is fine."""
    raw = await request.body()
    if len(raw) > MAX_BATCH_BYTES:
        log.warning("SMS queue refused from %s: %d bytes", _client(request), len(raw))
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Queue file too large")
    name, uid = await run_in_threadpool(_key_owner, request, authorization)
    items = parse_queue(raw.decode("utf-8", errors="replace"))[:MAX_BATCH_ITEMS]
    results = await run_in_threadpool(_store, uid, items) if items else []
    out = SmsBatchOut(**{r: results.count(r) for r in ("new", "ignored", "duplicate", "dropped")})
    log.info("SMS queue from %s via key %r: %d messages %s", _client(request), name, len(items), out.model_dump())
    return out
