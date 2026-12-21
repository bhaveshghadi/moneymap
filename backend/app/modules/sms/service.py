"""Bank SMS sent by your phone (an iPhone Shortcuts automation, or an Android SMS forwarder) into the Inbox.

An SMS becomes an Inbox item (gmail_message, source "sms") and is read by the same alert reader as bank
alert emails, so the Inbox offers a ready-to-check transaction. Nothing is saved as a transaction here.
One-time passwords are never stored."""

import hashlib
import re
import secrets
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy.orm import Session

from ..gmail.alerts import parse_alert
from ..gmail.models import GmailMessage
from ..gmail.twins import set_aside_if_twin

MAX_TEXT = 2000
KEY_PREFIX = "mm_sms_"

# One-time passwords are never stored. A message with an OTP word is dropped unless money already moved
# ("Rs 500 debited … Never share your OTP" is a real alert; "OTP 123456 … will be debited" is not). Any code
# next to an OTP word in a message that is kept is masked.
_OTP_WORD = (
    r"(?:otp|one[\s-]*time[\s-]*pass(?:word|code)?|passcode|verification\s+code|security\s+code|password|cvv|m-?pin)"
)
_OTP_ANY = re.compile(rf"\b{_OTP_WORD}\b", re.I)
_CODE_AFTER = re.compile(rf"(\b{_OTP_WORD}\b[^.\n\d]{{0,25}}?)\b\d{{4,8}}\b", re.I)
_CODE_BEFORE = re.compile(rf"\b\d{{4,8}}\b([^.\n\d]{{0,25}}?\b{_OTP_WORD}\b)", re.I)
_MOVED_WORDS = r"(?:debited|credited|spent|withdrawn|deducted|received|transferred|refunded|reversed)"
_MONEY_MOVED = re.compile(rf"\b{_MOVED_WORDS}\b", re.I)
_NOT_YET = re.compile(rf"\b(?:will|to|shall|would)\s+be\s+{_MOVED_WORDS}\b", re.I)


def new_key() -> str:
    return KEY_PREFIX + secrets.token_urlsafe(24)


def key_hash(key: str) -> str:
    return hashlib.sha256(key.strip().encode()).hexdigest()


def is_otp(text: str) -> bool:
    """An OTP / verification message: an OTP word, and no money has moved yet."""
    return bool(_OTP_ANY.search(text)) and not _MONEY_MOVED.search(_NOT_YET.sub(" ", text))


def mask_codes(text: str) -> str:
    """Hide any 4-8 digit code next to an OTP word (kept messages only)."""
    text = _CODE_AFTER.sub(lambda m: m[1] + "••••", text)
    return _CODE_BEFORE.sub(lambda m: "••••" + m[1], text)


def clean(text: str) -> str:
    return re.sub(r"[ \t]+", " ", text.replace("\r\n", "\n")).strip()


QUEUE_MARK = "@@"  # a queue file item starts with a line "@@ <ISO time it arrived>"; its SMS text follows


def parse_queue(raw: str) -> list[tuple[datetime | None, str]]:
    """Items of a phone's queue file: "@@ 2026-12-12T10:15:30+05:30" then the SMS text (any lines) until the
    next "@@". Text before the first mark is one item with no time. Empty items are skipped."""
    items: list[tuple[datetime | None, list[str]]] = [(None, [])]
    for line in raw.replace("\r\n", "\n").split("\n"):
        if line.startswith(QUEUE_MARK):
            stamp = line[len(QUEUE_MARK) :].strip()
            try:
                when = datetime.fromisoformat(stamp) if stamp else None
            except ValueError:
                when = None
            items.append((when, []))
        else:
            items[-1][1].append(line)
    out = []
    for when, lines in items:
        text = "\n".join(lines).strip()
        if text:
            out.append((when, text[:MAX_TEXT]))
    return out


@dataclass
class Received:
    result: str  # new | ignored (not a transaction) | duplicate | dropped (an OTP: not stored)
    id: str | None = None


def receive(db: Session, sender: str, text: str, received_at: datetime | None = None) -> Received:
    """Store one SMS in the Inbox (the caller commits)."""
    text, sender = clean(text), clean(sender)[:100]
    if is_otp(text):
        return Received("dropped")
    text = mask_codes(text)
    when = received_at or datetime.now()
    if when.tzinfo is not None:
        when = when.astimezone()  # this server's time zone, like the Inbox's emails
    when = when.replace(second=0, microsecond=0, tzinfo=None)
    mid = "sms-" + hashlib.sha256(f"{sender}\n{text}\n{when:%Y-%m-%dT%H:%M}".encode()).hexdigest()[:40]
    if db.get(GmailMessage, mid) is not None:
        return Received("duplicate", mid)
    alert = parse_alert(None, text, when) is not None
    m = GmailMessage(
        id=mid,
        source="sms",
        from_addr=sender or None,
        subject=None,
        sent_at=when,
        snippet=text[:300],
        body_text=text,
        doc_type="transaction_alert" if alert else None,
        status="new" if alert else "ignored",
    )
    db.add(m)
    if set_aside_if_twin(db, m):  # the same payment's alert email is already in the Inbox
        return Received("duplicate", mid)
    return Received("new" if alert else "ignored", mid)
