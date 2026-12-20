"""Phase 16 M2 — token_version monotonicity tests.

The DB must reject any UPDATE that would decrease users.token_version. This
closes the rollback-reopens-tokens finding (Phase 15 M2): a DB admin (or a
bug) can no longer roll the version backward, so an invalidated JWT can never
become valid again.

These tests connect DIRECTLY to the configured Postgres (the trigger is
Postgres-specific — SQLite has no equivalent), so they skip unless
DATABASE_URL points at Postgres. The trigger is created by Alembic migration
c5d6e7f8a9b0_token_version_monotonic_trigger.
"""
import uuid

import psycopg
import pytest
from sqlalchemy import text

from app.core.config import settings


pytestmark = pytest.mark.skipif(
    not settings.DATABASE_URL.startswith("postgres"),
    reason="monotonic trigger is Postgres-only; SQLite has no CREATE TRIGGER",
)


def _dsn():
    return settings.DATABASE_URL.replace("postgresql+psycopg://", "postgresql://")


def test_token_version_cannot_decrease_via_direct_db_update(db_session):
    """A direct UPDATE that lowers token_version must raise (trigger fires)."""
    from app.core.security import hash_password
    from app.models.user import User
    u = User(name="Mono", phone="0990006001",
             password_hash=hash_password("x"), role="patient",
             status="active", token_version=5)
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    uid = u.id
    db_session.commit()
    raised = False
    try:
        with psycopg.connect(_dsn()) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    "UPDATE users SET token_version = 2 WHERE id = %s",
                    (uid,),
                )
            conn.commit()
    except psycopg.errors.RaiseException:
        raised = True
    except psycopg.errors.Error:
        raised = True
    db_session.execute(text("DELETE FROM users WHERE id = :id"), {"id": uid})
    db_session.commit()
    assert raised, (
        "token_version was decreased without error — monotonic trigger missing"
    )


def test_token_version_can_increase(db_session):
    """Monotonic-up must still succeed (the trigger only blocks decreases)."""
    from app.core.security import hash_password
    from app.models.user import User
    u = User(name="Inc", phone="0990006002", password_hash=hash_password("x"),
             role="patient", status="active", token_version=3)
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    uid = u.id
    with psycopg.connect(_dsn()) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE users SET token_version = 7 WHERE id = %s",
                (uid,),
            )
        conn.commit()
    db_session.expire_all()
    fresh = db_session.get(User, uid)
    assert fresh.token_version == 7
    db_session.delete(fresh); db_session.commit()


def test_logout_all_still_bumps_version(client, db_session):
    """Existing token-invalidation flows must still work post-trigger."""
    from app.core.security import hash_password
    from app.models.user import User
    db_session.add(User(name="Lo", phone="0990006003",
                        password_hash=hash_password("SuperSecret1"),
                        role="patient", status="active", token_version=0))
    db_session.commit()
    r = client.post("/auth/login", json={"phone": "0990006003",
                                         "password": "SuperSecret1"})
    assert r.status_code == 200
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    assert client.get("/requests/me", headers=h).status_code == 200
    assert client.post("/auth/logout-all", headers=h).status_code == 200
    assert client.get("/requests/me", headers=h).status_code == 401
