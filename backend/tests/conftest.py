"""Pytest configuration: deterministic, no external services.

Strategy:
  * SQLite in-memory per test (StaticPool so one connection backs the session).
  * All application settings forced via env BEFORE the app module is imported.
  * get_db dependency overridden to yield the test session.
  * In-process scheduler disabled (interval=0).
  * UPLOAD_DIR redirected to a temp dir that is created/removed per test.
"""
import importlib
import os
import shutil
import tempfile
import uuid
from pathlib import Path

import pytest

# --- Force environment BEFORE importing the app or its config. ---
_TEST_SECRET = "test-only-secret-" + "a" * 48  # >= 32 chars, not a placeholder
os.environ["DATABASE_URL"] = "sqlite:///:memory:"
os.environ["JWT_SECRET_KEY"] = _TEST_SECRET
os.environ["JWT_ALGORITHM"] = "HS256"
os.environ["ACCESS_TOKEN_EXPIRE_MINUTES"] = "15"
os.environ["FRONTEND_URL"] = "http://localhost:3000"
os.environ["ENVIRONMENT"] = "test"  # test env (dev defaults for TRUSTED_HOSTS)
os.environ["TRUSTED_HOSTS"] = "*"  # bypass host validation in tests
os.environ["MAINTENANCE_SECRET"] = ""  # maintenance endpoints disabled
os.environ["SCHEDULER_EXPIRE_INTERVAL_SECONDS"] = "0"  # no in-process scheduler
os.environ["UPLOAD_DIR"] = ""  # set per-test below via settings override
os.environ["AI_PROVIDER"] = ""  # medication AI validation off by default
os.environ["AI_API_KEY"] = ""
os.environ["AI_MODEL"] = ""  # tests must not inherit dev .env model overrides
os.environ["COMPLIANCE_AI_PROVIDER"] = ""  # compliance AI off by default
os.environ["COMPLIANCE_AI_API_KEY"] = ""
os.environ["COMPLIANCE_AI_MODEL"] = ""
# Never touch the real Redis in tests: the upload/registration rate limiter
# falls back to the per-test SQLite DB when Redis is unavailable. Without
# this, the limiter would use the shared dev Redis and a test run's 429
# counters leak into the next run (symptom: random 429 on /auth/register).
os.environ["REDIS_URL"] = ""

# Small brute-force limits so tests run fast.
os.environ["LOGIN_MAX_IP_FAILURES"] = "10"
os.environ["LOGIN_MAX_EMAIL_FAILURES"] = "3"
os.environ["LOGIN_WINDOW_SECONDS"] = "300"
os.environ["LOGIN_LOCKOUT_SECONDS"] = "600"

# Now import config + app. Importing app triggers lifespan? No — FastAPI runs
# lifespan only via ASGI lifespan events (TestClient with 'with'). So importing
# is safe; the JWT-secret validator only runs at startup.
from app.core import config as _config  # noqa: E402

# A throwaway upload dir; overridden per-test by the fixture.
_CONFIG_UPLOAD_DIR = tempfile.mkdtemp(prefix="pharmy_uploads_")
_config.settings.UPLOAD_DIR = _CONFIG_UPLOAD_DIR

from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.api import deps as _deps  # noqa: E402
from app.database import session as _session_mod  # noqa: E402
from app.database.base import Base  # noqa: E402

# Register all models on Base.metadata.
import app.models.user  # noqa: E402, F401
import app.models.pharmacist_profile  # noqa: E402, F401
import app.models.medication_request  # noqa: E402, F401
import app.models.pharmacy_response  # noqa: E402, F401
import app.models.notification  # noqa: E402, F401
import app.models.push_subscription  # noqa: E402, F401
import app.models.device_token  # noqa: E402, F401
import app.models.audit_log  # noqa: E402, F401
import app.models.login_attempt  # noqa: E402, F401
import app.models.upload_attempt  # noqa: E402, F401
import app.models.refresh_session  # noqa: E402, F401
import app.models.exchange  # noqa: E402, F401
import app.models.open_service_entry  # noqa: E402, F401
import app.models.open_service_schedule  # noqa: E402, F401

from app.main import app  # noqa: E402


@pytest.fixture()
def db_session():
    """Fresh in-memory SQLite session with a clean schema per test."""
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(engine)
    Session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    session = Session()
    try:
        yield session
    finally:
        session.close()
        Base.metadata.drop_all(engine)
        engine.dispose()


@pytest.fixture()
def upload_dir(tmp_path, monkeypatch):
    """Per-test upload directory; also reflected into settings."""
    d = tmp_path / "uploads"
    d.mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr(_config.settings, "UPLOAD_DIR", str(d))
    return d


@pytest.fixture()
def client(db_session, upload_dir):
    """TestClient wired to the per-test SQLite session + upload dir.

    Uses the 'with' form so FastAPI lifespan runs (validating the JWT secret
    and starting/stopping the scheduler — which is disabled via env=0).
    """
    def _override_get_db():
        try:
            yield db_session
        finally:
            pass  # session lifetime managed by the fixture

    app.dependency_overrides[_deps.get_db] = _override_get_db
    # get_db is also imported indirectly into routers via app.database.session
    app.dependency_overrides[_session_mod.get_db] = _override_get_db
    # P1-3 test compatibility: run background tasks (notification fan-out)
    # synchronously on the request thread, so the test's session is used.
    # In production the daemon thread is the whole point of the P1-3 fix
    # (avoids blocking the request thread on N SSE publishes).
    from app.tasks import background as _background
    _background.set_run_synchronously(True)
    from fastapi.testclient import TestClient
    with TestClient(app) as c:
        yield c
    _background.set_run_synchronously(False)
    app.dependency_overrides.clear()


@pytest.fixture()
def threads(db_session):
    """Bind the concurrency-test session factory to the test SQLite engine.

    The concurrency tests in tests/test_concurrency.py open their OWN sessions
    (one per thread) to simulate parallel HTTP requests. This fixture points
    that factory at the same StaticPool-backed in-memory engine the rest of
    the test uses, so all threads see the same data.
    """
    from sqlalchemy.orm import sessionmaker
    import tests.test_concurrency as tc
    factory = sessionmaker(bind=db_session.bind, autoflush=False, autocommit=False)
    orig = tc._TEST_SESSION_FACTORY
    tc._TEST_SESSION_FACTORY = factory
    try:
        yield factory
    finally:
        tc._TEST_SESSION_FACTORY = orig


# --- helpers shared by tests ---

_PHONE_COUNTER = {"i": 0}


def make_phone(prefix: str = "090000") -> str:
    """Return a unique 0XXXXXXXXX phone for test fixtures.

    The counter guarantees uniqueness within a test process; callers that need
    a deterministic value (e.g. a literal in a docstring) can pass ``prefix``
    and supply a 4-digit suffix themselves.
    """
    _PHONE_COUNTER["i"] += 1
    return f"{prefix}{_PHONE_COUNTER['i']:04d}"


def make_png_bytes(size: int = 200) -> bytes:
    """Return bytes that pass the image type+extension checks (png)."""
    return b"\x89PNG\r\n\x1a\n" + b"\x00" * max(0, size - 8)


@pytest.fixture()
def register_helpers(client, db_session):
    """Convenience: create a patient/admin and return login headers."""
    from app.core.security import hash_password
    from app.models.user import User

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        u = User(
            name=role.title(),
            phone=phone,
            password_hash=hash_password("SuperSecret1"),
            role=role,
            status=status,
            token_version=0,
        )
        db_session.add(u)
        db_session.commit()
        db_session.refresh(u)
        return u

    def _login(phone):
        r = client.post(
            "/auth/login",
            json={"phone": phone, "password": "SuperSecret1"},
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _create, _login


def _png_with_wilaya(wilaya_codes: list[str] | None = None):
    """Multipart files payload for /requests plus a Form fields dict with
    a default wilaya code so legacy tests don't have to opt in.

    Returns ``(files, data)`` ready to splat into ``client.post(..., files=..., data=...)``.
    """
    from app.core.algeria import normalise_wilaya_codes

    if wilaya_codes is None:
        wilaya_codes = ["19"]  # Setif
    else:
        # Validate eagerly so failures point at the test, not the server.
        wilaya_codes = normalise_wilaya_codes(wilaya_codes)
    return _png(), {"wilaya_codes": wilaya_codes}
