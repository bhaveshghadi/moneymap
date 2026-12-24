import threading
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from ...config import get_settings
from ...core.crypto import decrypt
from ...core.users import Login, login_count, users_session
from . import two_step
from .schemas import (
    AuthStatus,
    Credentials,
    PasswordChange,
    RecoveryCodes,
    SetupIn,
    TwoStepCode,
    TwoStepProof,
    TwoStepSetup,
    TwoStepStart,
    TwoStepStatus,
)
from .security import clear_session, current_user, hash_password, set_session, user_from_request, verify_password
from .service import prepare_user_data

router = APIRouter(prefix="/auth", tags=["auth"])
_login_lock = threading.Lock()


def _now() -> datetime:
    """Naive UTC, matching how SQLite stores DateTime columns."""
    return datetime.now(UTC).replace(tzinfo=None)


def _status(user: Login | None) -> AuthStatus:
    return AuthStatus(
        setup_required=False,
        authenticated=user is not None,
        username=user.username if user else None,
        display_name=user.display_name if user else None,
        is_admin=bool(user and user.is_admin),
        must_change_password=bool(user and user.must_change_password),
    )


@router.get("/status", response_model=AuthStatus)
def auth_status(request: Request) -> AuthStatus:
    with users_session() as db:
        if login_count(db) == 0:
            return AuthStatus(setup_required=True, authenticated=False)
    return _status(user_from_request(request))


@router.post("/setup", response_model=AuthStatus)
def setup(body: SetupIn, request: Request, response: Response) -> AuthStatus:
    """First run only: the first person, who is the admin (they add everyone else)."""
    with users_session() as db:
        if login_count(db) > 0:
            raise HTTPException(status.HTTP_409_CONFLICT, "Setup has already been completed")
        user = Login(username=body.username.strip(), password_hash=hash_password(body.password), is_admin=True)
        user.last_login_at = _now()
        db.add(user)
        db.commit()
    prepare_user_data(user.id)
    set_session(response, user, request)
    return _status(user)


@router.post("/login", response_model=AuthStatus)
def login(body: Credentials, request: Request, response: Response) -> AuthStatus:
    """Password, then (when two-step sign-in is on) a code. Without the code the answer is 401
    {code: "code_required"}; wrong codes count towards the lockout like wrong passwords do."""
    with _login_lock, users_session() as db:  # one at a time: parallel guesses can't slip past the count
        user = db.scalar(select(Login).where(Login.username == body.username.strip()))
        if user is not None and user.locked_until and user.locked_until > _now():
            minutes = max(1, int((user.locked_until - _now()).total_seconds() // 60) + 1)
            raise HTTPException(
                status.HTTP_429_TOO_MANY_REQUESTS, f"Too many wrong tries. Try again in {minutes} minute(s)."
            )
        if user is None or not verify_password(body.password, user.password_hash):
            if user is not None:
                _count_failure(db, user)
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Wrong username or password")
        if user.disabled:
            raise HTTPException(status.HTTP_403_FORBIDDEN, "This account is turned off. Ask your admin.")
        if user.totp_secret:
            if not (body.code or "").strip():
                # the failure count stays: knowing the password must not buy more guesses at the code
                raise HTTPException(
                    status.HTTP_401_UNAUTHORIZED,
                    {"code": "code_required", "message": "Enter the code from your authenticator app."},
                )
            if not two_step.accept(user, body.code):
                _count_failure(db, user)
                raise HTTPException(
                    status.HTTP_401_UNAUTHORIZED,
                    {"code": "wrong_code", "message": "That code is wrong or was already used. Try the next one."},
                )
        user.failed_logins = 0
        user.locked_until = None
        user.last_login_at = _now()
        db.commit()
    set_session(response, user, request)
    return _status(user)


def _count_failure(db: Session, user: Login) -> None:
    s = get_settings()
    user.failed_logins += 1
    if user.failed_logins >= s.max_failed_logins:
        user.locked_until = _now() + timedelta(minutes=s.lockout_minutes)
        user.failed_logins = 0
    db.commit()


@router.post("/logout", status_code=204)
def logout(response: Response) -> None:
    clear_session(response)


@router.post("/password", status_code=204)
def change_password(
    body: PasswordChange, request: Request, response: Response, user: Login = Depends(current_user)
) -> None:
    if not user.must_change_password and not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is wrong")
    if verify_password(body.new_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a password different from the current one")
    with users_session() as db:
        me = db.get(Login, user.id)
        me.password_hash = hash_password(body.new_password)
        me.session_version += 1  # signs out every other session
        me.must_change_password = False
        db.commit()
    set_session(response, me, request)  # …but keeps this one signed in


# ---------------------------------------------------------------- two-step sign-in (your own login)


def _check_password(user: Login, password: str) -> None:
    if not verify_password(password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The password is wrong")


@router.get("/two-step", response_model=TwoStepStatus)
def two_step_status(user: Login = Depends(current_user)) -> TwoStepStatus:
    return TwoStepStatus(on=bool(user.totp_secret), recovery_left=two_step.recovery_left(user))


@router.post("/two-step/start", response_model=TwoStepSetup)
def two_step_start(body: TwoStepStart, user: Login = Depends(current_user)) -> TwoStepSetup:
    """A new secret for the authenticator app. Nothing changes until a code from it is confirmed."""
    _check_password(user, body.password)
    if user.totp_secret:
        raise HTTPException(status.HTTP_409_CONFLICT, "Two-step sign-in is already on.")
    secret = two_step.new_secret()
    with users_session() as db:
        db.get(Login, user.id).totp_pending = two_step.store_secret(secret)
        db.commit()
    uri = two_step.setup_uri(secret, user.username)
    return TwoStepSetup(secret=secret, uri=uri, qr=two_step.qr_svg(uri))


@router.post("/two-step/confirm", response_model=RecoveryCodes)
def two_step_confirm(
    body: TwoStepCode, request: Request, response: Response, user: Login = Depends(current_user)
) -> RecoveryCodes:
    """The app shows the right code: switch it on. Other devices are signed out."""
    with _login_lock, users_session() as db:
        me = db.get(Login, user.id)
        if me.totp_secret or not me.totp_pending:
            raise HTTPException(status.HTTP_409_CONFLICT, "Start the set-up again.")
        step = two_step.matching_step(decrypt(me.totp_pending), "".join(body.code.split()))
        if step is None:
            raise HTTPException(
                status.HTTP_400_BAD_REQUEST,
                "That code doesn't match. Check that the phone's time is set automatically.",
            )
        me.totp_secret, me.totp_pending, me.totp_last_step = me.totp_pending, None, step
        codes = two_step.new_recovery_codes(me)
        me.session_version += 1
        db.commit()
    set_session(response, me, request)
    return RecoveryCodes(recovery_codes=codes)


def _prove(db: Session, uid: int, body: TwoStepProof) -> Login:
    me = db.get(Login, uid)
    _check_password(me, body.password)
    if not me.totp_secret:
        raise HTTPException(status.HTTP_409_CONFLICT, "Two-step sign-in is off.")
    if not two_step.accept(me, body.code):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That code is wrong or was already used. Try the next one.")
    return me


@router.post("/two-step/recovery-codes", response_model=RecoveryCodes)
def two_step_new_codes(body: TwoStepProof, user: Login = Depends(current_user)) -> RecoveryCodes:
    with _login_lock, users_session() as db:
        codes = two_step.new_recovery_codes(_prove(db, user.id, body))
        db.commit()
    return RecoveryCodes(recovery_codes=codes)


@router.post("/two-step/off", status_code=204)
def two_step_off(body: TwoStepProof, user: Login = Depends(current_user)) -> None:
    with _login_lock, users_session() as db:
        two_step.turn_off(_prove(db, user.id, body))
        db.commit()
