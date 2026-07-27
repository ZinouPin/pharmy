import hashlib
import secrets

from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt as _bcrypt
import jwt

from app.core.config import settings


def hash_password(password: str) -> str:
    """Hash a plaintext password using bcrypt (12 rounds, same as pre-v1)."""
    return _bcrypt.hashpw(
        password.encode("utf-8"), _bcrypt.gensalt(rounds=12)
    ).decode("utf-8")


def verify_password(password: str, hashed: str) -> bool:
    """Verify a plaintext password against a bcrypt hash."""
    return _bcrypt.checkpw(
        password.encode("utf-8"), hashed.encode("utf-8")
    )


def generate_refresh_token() -> str:
    """Generate a cryptographically random refresh token (256 bits, hex)."""
    return f"phr_{secrets.token_hex(32)}"


def hash_refresh_token(token: str) -> str:
    """Hash a refresh token using SHA-256 for storage.

    Uses the dedicated REFRESH_TOKEN_PEPPER to prevent rainbow-table attacks
    on the stored hashes.  When REFRESH_TOKEN_PEPPER is empty (development
    convenience), falls back to JWT_SECRET_KEY — see the deployment docs for
    the rotation contract.

    Rotating JWT_SECRET_KEY is safe.  Rotating REFRESH_TOKEN_PEPPER
    invalidates every stored refresh-session hash (a documented force-logout).
    """
    pepper = settings.REFRESH_TOKEN_PEPPER or settings.JWT_SECRET_KEY
    return hashlib.sha256(
        (token + pepper).encode("utf-8")
    ).hexdigest()


def create_access_token(
    subject: str,
    role: str,
    token_version: int = 0,
    expires_delta: timedelta | None = None,
) -> str:
    """Create a signed JWT access token.

    Payload:
        {
            "sub": "<user_uuid>",
            "role": "<user_role>",
            "ver": <token_version>,   # Objective 6 — invalidation signal
            "iat": <issued_at>,
            "exp": <expiration>
        }

    ``token_version`` is the user's current version at issue time. On every
    protected request, get_current_user compares it to the DB value; any
    mismatch (e.g. after suspend/logout-all/password-reset) invalidates the
    token without a server-side denylist.
    """
    now = datetime.now(timezone.utc)
    expire = now + (
        expires_delta
        if expires_delta is not None
        else timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode: dict[str, Any] = {
        "sub": subject,
        "role": role,
        "ver": int(token_version),
        "iat": now,
        "exp": expire,
    }
    return jwt.encode(
        to_encode,
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate a JWT access token. Raises jwt.PyJWTError on failure."""
    return jwt.decode(
        token,
        settings.JWT_SECRET_KEY,
        algorithms=[settings.JWT_ALGORITHM],
    )
