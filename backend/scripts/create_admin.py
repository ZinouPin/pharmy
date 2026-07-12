"""One-off admin seeder.

Creates an `admin` user (role='admin', status='active') in the live database
using the app's own bcrypt hashing, so the credentials work against /auth/login.

Usage:
    python -m scripts.create_admin                          # defaults
    python -m scripts.create_admin --phone 0990000999 --password secret --name "Jane"
"""
from __future__ import annotations

import argparse
import re
import sys

from sqlalchemy import select

from app.core.security import hash_password
from app.database.session import SessionLocal
from app.models.user import User

DEFAULT_PHONE = "0990000999"
DEFAULT_PASSWORD = "admin12345"
DEFAULT_NAME = "Platform Admin"

# Mirrored from the schema to keep the CLI self-contained.
_PHONE_REGEX = re.compile(r"^0\d{9}$")


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed an admin user.")
    parser.add_argument("--phone", default=DEFAULT_PHONE)
    parser.add_argument("--password", default=DEFAULT_PASSWORD)
    parser.add_argument("--name", default=DEFAULT_NAME)
    args = parser.parse_args()

    if not _PHONE_REGEX.match(args.phone):
        print(
            f"[error] Invalid phone {args.phone!r}. Expected 0XXXXXXXXX format.",
            file=sys.stderr,
        )
        return 2

    with SessionLocal() as db:
        existing = db.scalar(select(User).where(User.phone == args.phone))
        if existing is not None:
            # Promote / repair an existing account instead of failing.
            existing.role = "admin"
            existing.status = "active"
            existing.password_hash = hash_password(args.password)
            existing.token_version = (existing.token_version or 0) + 1
            db.commit()
            print(f"[ok] Promoted existing user {args.phone} to admin (status=active).")
            print(f"     id={existing.id}")
            return 0

        user = User(
            name=args.name,
            phone=args.phone,
            password_hash=hash_password(args.password),
            role="admin",
            status="active",
        )
        db.add(user)
        db.commit()
        print(f"[ok] Created admin user {args.phone} (status=active).")
        print(f"     id={user.id}")
        return 0


if __name__ == "__main__":
    sys.exit(main())
