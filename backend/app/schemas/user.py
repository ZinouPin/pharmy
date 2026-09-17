import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator


_PHONE_REGEX = re.compile(r"^0\d{9}$")


class UserRegister(BaseModel):
    """Payload for POST /auth/register (patient)."""

    name: str = Field(..., min_length=1, max_length=100)
    phone: str = Field(..., min_length=7, max_length=32)
    password: str = Field(..., min_length=8, max_length=255)
    role: Literal["patient", "pharmacist"]

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, v: str) -> str:
        if not _PHONE_REGEX.match(v):
            raise ValueError("phone must be in 0XXXXXXXXX format.")
        return v

    @field_validator("password")
    @classmethod
    def _validate_password(cls, v: str) -> str:
        if not re.search(r"[A-Z]", v):
            raise ValueError("password must contain at least one uppercase letter.")
        if not re.search(r"[a-z]", v):
            raise ValueError("password must contain at least one lowercase letter.")
        if not re.search(r"\d", v):
            raise ValueError("password must contain at least one digit.")
        return v


class UserLogin(BaseModel):
    phone: str = Field(..., min_length=1, max_length=32)
    password: str = Field(..., min_length=1, max_length=255)
    # Remember-me: True (default) persists the refresh cookie for
    # REFRESH_TOKEN_EXPIRE_DAYS; False issues a session cookie that dies
    # with the browser. Never a password — only cookie persistence.
    remember: bool = True

    @field_validator("phone")
    @classmethod
    def _validate_phone(cls, v: str) -> str:
        if not _PHONE_REGEX.match(v):
            raise ValueError("phone must be in 0XXXXXXXXX format.")
        return v


class UserRead(BaseModel):
    """Complete user shape — only used by the owning user themselves and admin
    surfaces. NEVER use this in a pharmacy-facing payload; the patient-object
    surfaces feed pharmacists must use ``UserPublic`` (no contact info) or
    ``UserWithPhoneRead`` (gated by the pharmacy's phone perk).
    """
    id: uuid.UUID
    name: str
    phone: str
    role: str
    status: str
    created_at: datetime

    model_config = {"from_attributes": True}


class UserPublic(BaseModel):
    """Identity-safe public projection for pharmacy-facing surfaces (id only).

    The patient's name is intentionally NOT exposed on any pharmacist-facing
    surface — pharmacies identify requests via request_id, not by who posted.
    Phone is also hidden unless the pharmacy has the explicit
    ``phone_perk_granted`` flag (see :class:`UserWithPhoneRead`). Use this as
    the default patient shape returned on /requests/active and /requests/search.
    """
    id: uuid.UUID

    model_config = {"from_attributes": True}


class UserWithPhoneRead(UserPublic):
    """Patient shape used ONLY when the requesting pharmacist holds the
    ``phone_perk_granted`` flag. Extends :class:`UserPublic` with the phone.
    The patient name is never included, even here — see :class:`UserPublic`
    for the rationale.

    Handlers select between ``UserPublic`` and this variant on every read; the
    perk flag is re-checked per request, never trusted from cache, so a recent
    revocation takes effect on the next response.
    """
    phone: str | None = None
