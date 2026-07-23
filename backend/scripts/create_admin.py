"""One-off admin seeder.

Creates an `admin` user (role='admin', status='active') in the live database
using the app's own bcrypt hashing, so the credentials work against /auth/login.

Usage:
    python -m scripts.create_admin                          # defaults
    python -m scripts.create_admin --phone 0990000999 --password secret --name "Jane"

P1-19 fix: if invoked via `docker exec` (bypassing the container's normal
entrypoint), DATABASE_URL / JWT_SECRET_KEY are not in the process env. The
entrypoint shim (`scripts/entrypoint-backend.sh`) normally reads them from
the Docker secret files at /run/secrets/; this script does the same as a
fallback so the operator does not have to know about that wiring.
"""
from __future__ import annotations

# Version banner — printed immediately so the operator can confirm which
# build of the script is actually running inside the container. If the
# banner says "v1" but you expect "v2", the backend image was not rebuilt
# after the latest commit (`docker compose build --no-cache backend`).
_SCRIPT_VERSION = "v2 (P1-19: module-level env bootstrap)"

import argparse
import os
import re
import sys

print(f"[create_admin] running {_SCRIPT_VERSION}", file=sys.stderr)

from sqlalchemy import select  # noqa: E402  (import after env bootstrap)

from app.core.security import hash_password  # noqa: E402
from app.database.session import SessionLocal  # noqa: E402
from app.models.user import User  # noqa: E402

DEFAULT_PHONE = "0990000999"
DEFAULT_PASSWORD = "admin12345"
DEFAULT_NAME = "Platform Admin"

# Mirrored from the schema to keep the CLI self-contained.
_PHONE_REGEX = re.compile(r"^0\d{9}$")


def _bootstrap_env_from_secrets() -> None:
    """Read DATABASE_URL / JWT_SECRET_KEY from Docker secrets if not already set.

    The production container's entrypoint (`scripts/entrypoint-backend.sh`)
    assembles these env vars from /run/secrets/postgres_password and
    /run/secrets/jwt_secret. When an operator runs this script via
    `docker exec` they bypass the entrypoint, so pydantic-settings fails
    with "Field required" before the script can do anything. This helper
    mirrors the entrypoint's logic so the script is self-sufficient.

    No-op outside a container (the secret files won't exist).
    """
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


# P1-19 fix: bootstrap the env BEFORE the app.* imports below. The imports
# trigger pydantic-settings validation, which fails with "Field required"
# if DATABASE_URL / JWT_SECRET_KEY are not in the process env. Running the
# bootstrap at module level guarantees the env is populated before any
# `from app...` import is resolved.
_bootstrap_env_from_secrets()

from sqlalchemy import select  # noqa: E402  (import after env bootstrap)

from app.core.security import hash_password  # noqa: E402
from app.database.session import SessionLocal  # noqa: E402
from app.models.user import User  # noqa: E402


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
