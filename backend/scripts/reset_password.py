"""Reset a user's password.

Updates the bcrypt hash and bumps ``token_version`` so existing sessions
(refresh tokens + JWTs) are invalidated — the user must log in again
with the new password.

Usage:
    python -m scripts.reset_password                      # interactive (prompts)
    python -m scripts.reset_password --phone 0900000001 --password "NewPass1"
    python -m scripts.reset_password --phone 0900000001 --generate

When ``--generate`` is used, a random 16-char password meeting the app's
strength rules (uppercase + lowercase + digit) is printed to stdout. The
operator copies it and delivers it out of band.

Supports Docker secrets bootstrap (same as ``create_admin.py``): the script
reads ``/run/secrets/postgres_password`` and ``/run/secrets/jwt_secret``
when ``DATABASE_URL`` / ``JWT_SECRET_KEY`` are not in the process env, so
``docker exec`` works without manual env injection.
"""
from __future__ import annotations

import argparse
import os
import re
import secrets
import string
import sys

_SCRIPT_VERSION = "v1"
print(f"[reset-password] {_SCRIPT_VERSION}", file=sys.stderr)

_PHONE_REGEX = re.compile(r"^0\d{9}$")

# Password rules matching app/schemas/user.py RegisterRequest.
_PASSWORD_MIN_LENGTH = 8
_PASSWORD_MAX_LENGTH = 255


def _bootstrap_env_from_secrets() -> None:
    """Mirror create_admin.py's Docker-secret bootstrap."""
    secret_dir = "/run/secrets"

    if "DATABASE_URL" not in os.environ:
        pg_pass_path = os.path.join(secret_dir, "postgres_password")
        if os.path.exists(pg_pass_path):
            pg_user = os.environ.get("POSTGRES_USER", "pharmy")
            pg_db = os.environ.get("POSTGRES_DB", "pharmy")
            pg_pass = open(pg_pass_path).read().rstrip("\n")
            os.environ["DATABASE_URL"] = (
                f"postgresql+psycopg://{pg_user}:{pg_pass}@postgres:5432/{pg_db}"
            )

    if "JWT_SECRET_KEY" not in os.environ:
        jwt_path = os.path.join(secret_dir, "jwt_secret")
        if os.path.exists(jwt_path):
            os.environ["JWT_SECRET_KEY"] = open(jwt_path).read().rstrip("\n")


_bootstrap_env_from_secrets()

from sqlalchemy import select  # noqa: E402

from app.core.security import hash_password  # noqa: E402
from app.database.session import SessionLocal  # noqa: E402
from app.models.user import User  # noqa: E402


def _validate_phone(phone: str) -> str:
    if not _PHONE_REGEX.match(phone):
        print(
            f"[error] Invalid phone {phone!r}. Expected 0XXXXXXXXX format.",
            file=sys.stderr,
        )
        sys.exit(2)


def _validate_password(password: str) -> None:
    if len(password) < _PASSWORD_MIN_LENGTH:
        print(
            f"[error] Password must be at least {_PASSWORD_MIN_LENGTH} characters.",
            file=sys.stderr,
        )
        sys.exit(2)
    if len(password) > _PASSWORD_MAX_LENGTH:
        print(
            f"[error] Password must be at most {_PASSWORD_MAX_LENGTH} characters.",
            file=sys.stderr,
        )
        sys.exit(2)
    if not re.search(r"[A-Z]", password):
        print(
            "[error] Password must contain at least one uppercase letter.",
            file=sys.stderr,
        )
        sys.exit(2)
    if not re.search(r"[a-z]", password):
        print(
            "[error] Password must contain at least one lowercase letter.",
            file=sys.stderr,
        )
        sys.exit(2)
    if not re.search(r"\d", password):
        print(
            "[error] Password must contain at least one digit.",
            file=sys.stderr,
        )
        sys.exit(2)


def _generate_password() -> str:
    """Generate a password meeting the app's strength rules."""
    # Guarantee at least one of each required character class.
    upper = secrets.choice(string.ascii_uppercase)
    lower = secrets.choice(string.ascii_lowercase)
    digit = secrets.choice(string.digits)
    rest = "".join(secrets.choice(string.ascii_letters + string.digits) for _ in range(13))
    combined = list(upper + lower + digit + rest)
    secrets.SystemRandom().shuffle(combined)
    return "".join(combined)


def main() -> int:
    parser = argparse.ArgumentParser(description="Reset a user's password.")
    parser.add_argument("--phone", help="Phone number of the user (0XXXXXXXXX)")
    parser.add_argument(
        "--password",
        help="New password (min 8 chars, uppercase + lowercase + digit). "
        "Mutually exclusive with --generate. If omitted and --generate "
        "is not set, prompts interactively.",
    )
    parser.add_argument(
        "--generate",
        action="store_true",
        help="Generate a random password. Mutually exclusive with --password.",
    )
    args = parser.parse_args()

    # --- resolve phone --------------------------------------------------------
    phone = (args.phone or "").strip()
    if not phone:
        phone = input("Phone (0XXXXXXXXX): ").strip()
    _validate_phone(phone)

    # --- resolve password -----------------------------------------------------
    if args.password and args.generate:
        print("[error] --password and --generate are mutually exclusive.", file=sys.stderr)
        return 2

    password: str | None = None

    if args.generate:
        password = _generate_password()
    elif args.password:
        password = args.password
    else:
        import getpass

        while True:
            p1 = getpass.getpass("New password: ")
            if not p1:
                print("[error] Password cannot be empty.", file=sys.stderr)
                continue
            p2 = getpass.getpass("Confirm new password: ")
            if p1 != p2:
                print("[error] Passwords do not match.", file=sys.stderr)
                continue
            password = p1
            break

    _validate_password(password)

    # --- update ----------------------------------------------------------------
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.phone == phone))
        if user is None:
            print(f"[error] No user found with phone {phone!r}.", file=sys.stderr)
            return 1

        old_version = user.token_version or 0
        user.password_hash = hash_password(password)
        user.token_version = old_version + 1
        db.commit()
        db.refresh(user)

        print(f"[ok] Password reset for {user.name} ({user.phone}, role={user.role}).")
        print(f"     id={user.id}")
        print(f"     token_version {old_version} -> {user.token_version}")
        if args.generate:
            print()
            print(f"Generated password: {password}")
            print("(This is the only time the password is shown. Copy it now.)")

    return 0


if __name__ == "__main__":
    sys.exit(main())
