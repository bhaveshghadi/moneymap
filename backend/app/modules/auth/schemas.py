from pydantic import BaseModel, Field


class AuthStatus(BaseModel):
    setup_required: bool
    authenticated: bool
    username: str | None = None
    display_name: str | None = None
    is_admin: bool = False
    must_change_password: bool = False  # set by the admin's temporary password


class Credentials(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=256)
    code: str | None = Field(default=None, max_length=32)  # two-step sign-in: app code or recovery code


class SetupIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=8, max_length=256)


class PasswordChange(BaseModel):
    current_password: str = ""  # not needed while on the admin's temporary password (just used to sign in)
    new_password: str = Field(min_length=8, max_length=256)


class TwoStepStatus(BaseModel):
    on: bool
    recovery_left: int = 0


class TwoStepStart(BaseModel):
    password: str = Field(min_length=1, max_length=256)


class TwoStepSetup(BaseModel):
    secret: str  # to type in by hand
    uri: str  # opens the authenticator app on a phone
    qr: str  # the same as an image


class TwoStepCode(BaseModel):
    code: str = Field(min_length=1, max_length=32)


class TwoStepProof(TwoStepStart, TwoStepCode):
    """Password and a code: to turn it off or get new recovery codes."""


class RecoveryCodes(BaseModel):
    recovery_codes: list[str]  # shown once
