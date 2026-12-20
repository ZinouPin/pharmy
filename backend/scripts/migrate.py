"""Migration entrypoint with a Postgres advisory lock (Phase 14 O3).

Runs `alembic upgrade head` while holding a session-level advisory lock so
that concurrent starters (multi-replica boot, rolling deploy) CANNOT race the
migration. Exactly one replica executes the migrations; the others block on
pg_advisory_lock until the winner finishes, then alembic sees head==target and
is an instant no-op for them.

USAGE
-----
Standard (from the backend/ dir, picks up DATABASE_URL from .env):

    python scripts/migrate.py

In Docker (the image CMD):
    python scripts/migrate.py && uvicorn app.main:app ...

WHY A SESSION-LEVEL ADVISORY LOCK (not an init container)
---------------------------------------------------------
An init container is the cleanest answer, but it requires orchestrator
support (K8s initContainers, compose's depends_on with health gates is
weaker). The advisory lock is a single-process DB primitive that works
identically in compose, k8s, and ECS, and degrades gracefully: if a holder
crashes mid-migration, the session closes and the lock is released
automatically (session-level locks are released when the DB session ends).

The lock key is a fixed int (hashed from a stable string) so every replica
contends on the SAME lock.
"""
import hashlib
import os
import pathlib
import sys

_ROOT = str(pathlib.Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)


def _lock_key() -> int:
    """Stable 64-bit key for pg_advisory_lock (same across all replicas)."""
    h = hashlib.sha1(b"pharmy:migration-lock-v1").digest()
    return int.from_bytes(h[:8], "big", signed=True)


def _is_postgres(url: str) -> bool:
    return url.startswith("postgres")


def _psycopg_dsn(url: str) -> str:
    """Convert the SQLAlchemy-style URL to a plain psycopg DSN.

    SQLAlchemy URLs use 'postgresql+psycopg://...'; psycopg.connect wants
    'postgresql://...'. Strip the '+driver' infix.
    """
    return url.replace("postgresql+psycopg://", "postgresql://").replace(
        "postgresql+psycopg2://", "postgresql://"
    )


def main() -> int:
    from app.core.config import settings

    if not _is_postgres(settings.DATABASE_URL):
        # SQLite / other — no advisory lock concept; just run alembic directly
        # (these are dev/test paths where concurrency is not a concern).
        import alembic.config
        alembic.config.main(argv=["upgrade", "head"], prog="alembic")
        return 0

    import psycopg

    lock_key = _lock_key()
    # autocommit=True so pg_advisory_lock is session-scoped and not bound to a
    # transaction we then close.
    conn = psycopg.connect(_psycopg_dsn(settings.DATABASE_URL), autocommit=True)
    try:
        cur = conn.cursor()
        # Block until we hold the lock. Other replicas wait here.
        cur.execute("SELECT pg_advisory_lock(%s)", (lock_key,))
        cur.fetchone()
        try:
            print(f"[migrate] advisory lock acquired (key={lock_key}); "
                  f"running alembic upgrade head", flush=True)
            import alembic.config
            alembic.config.main(argv=["upgrade", "head"], prog="alembic")
        finally:
            # Release so the next replica can proceed (it will then see head
            # is current and skip all migrations).
            cur.execute("SELECT pg_advisory_unlock(%s)", (lock_key,))
            cur.fetchone()
    finally:
        conn.close()
    print("[migrate] done", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
