"""Two-step sign-in: a 6-digit code from an authenticator app (iPhone Passwords, Google
Authenticator …) after the password. Standard TOTP (RFC 6238: SHA-1, 30 s, 6 digits).

The secret is encrypted in users.db (core/crypto). Recovery codes are kept as SHA-256 only and
work once each. A code can't be used twice (`totp_last_step`)."""

import base64
import hashlib
import hmac
import json
import re
import secrets
import time
from urllib.parse import quote

import segno

from ...core.crypto import DecryptError, decrypt, encrypt
from ...core.users import Login

STEP = 30
DRIFT = 1  # the phone's clock may be one step (30 s) off either way
RECOVERY_CODES = 8
_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alikes (0/o, 1/l/i)


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode()


def code_at(secret: str, step: int) -> str:
    digest = hmac.new(base64.b32decode(secret), step.to_bytes(8, "big"), hashlib.sha1).digest()
    at = digest[-1] & 0x0F
    return f"{(int.from_bytes(digest[at : at + 4], 'big') & 0x7FFFFFFF) % 1_000_000:06d}"


def matching_step(secret: str, code: str, after: int = 0) -> int | None:
    """The time step this code belongs to (only steps later than the last one used), or None."""
    now = int(time.time()) // STEP
    for step in range(now - DRIFT, now + DRIFT + 1):
        if step > after and hmac.compare_digest(code_at(secret, step), code):
            return step
    return None


def setup_uri(secret: str, username: str) -> str:
    return f"otpauth://totp/{quote(f'MoneyMap:{username}')}?secret={secret}&issuer=MoneyMap"


def qr_svg(uri: str) -> str:
    """The code to scan, as an image address (black on white in both themes)."""
    return segno.make(uri, error="m").svg_data_uri(scale=5, border=3, dark="#000", light="#fff")


def _clean(code: str) -> str:
    return re.sub(r"[\s-]", "", code).lower()


def _hash(code: str) -> str:
    return hashlib.sha256(_clean(code).encode()).hexdigest()


def new_recovery_codes(user: Login) -> list[str]:
    """Fresh one-time codes (the older ones stop working); shown once, only their hashes are kept."""
    codes = [
        "-".join("".join(secrets.choice(_ALPHABET) for _ in range(5)) for _ in range(2)) for _ in range(RECOVERY_CODES)
    ]
    user.totp_recovery = json.dumps([_hash(c) for c in codes])
    return codes


def recovery_left(user: Login) -> int:
    return len(json.loads(user.totp_recovery or "[]"))


def store_secret(secret: str) -> str:
    return encrypt(secret)


def accept(user: Login, code: str) -> bool:
    """Is this the person's current code, or one of their recovery codes? Uses it up (caller commits)."""
    code = _clean(code)
    if re.fullmatch(r"\d{6}", code):
        try:
            step = matching_step(decrypt(user.totp_secret), code, user.totp_last_step or 0)
        except DecryptError:  # the server's secret key changed: only a recovery code (or the admin) helps
            return False
        if step is None:
            return False
        user.totp_last_step = step
        return True
    left = json.loads(user.totp_recovery or "[]")
    h = _hash(code)
    if h not in left:
        return False
    left.remove(h)
    user.totp_recovery = json.dumps(left)
    return True


def turn_off(user: Login) -> None:
    user.totp_secret = user.totp_pending = user.totp_recovery = None
    user.totp_last_step = 0
