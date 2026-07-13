"""Phase 12 tests: retention cleanup, health/ready, metrics, scheduler jobs."""
import uuid
from datetime import datetime, timedelta, timezone

from app.models.notification import Notification
from app.models.login_attempt import LoginAttempt


def test_retention_purges_aged_read_notifications_and_attempts(client, db_session):
    from app.services.retention_service import RetentionService

    # Seed: an OLD read notification (should be purged) and a NEW read one (kept),
    # plus an OLD login attempt (purged) and a NEW one (kept). login_attempts.user_id
    # is an FK so use a real user; notifications.user_id too. Easiest: create a user.
    from app.core.security import hash_password
    from app.models.user import User
    u = User(name="R", phone="0990003201", password_hash=hash_password("SuperSecret1"),
             role="patient", status="active", token_version=0)
    db_session.add(u); db_session.flush()
    uid = u.id

    old = datetime.now(timezone.utc) - timedelta(days=400)
    db_session.add_all([
        Notification(user_id=uid, type="x", title="old-read", message="m",
                     is_read=True, created_at=old),
        Notification(user_id=uid, type="x", title="new-read", message="m",
                     is_read=True, created_at=datetime.now(timezone.utc)),
        Notification(user_id=uid, type="x", title="unread", message="m",
                     is_read=False, created_at=old),  # never purged (unread)
        LoginAttempt(identifier="+212000000001", success=False, created_at=old),
        LoginAttempt(identifier="+212000000002", success=False,
                     created_at=datetime.now(timezone.utc)),
    ])
    db_session.commit()

    # Tighten retention to 1 day for the test.
    from app.core import config as cfg
    orig_n = cfg.settings.NOTIFICATION_RETENTION_SECONDS
    orig_l = cfg.settings.LOGIN_ATTEMPT_RETENTION_SECONDS
    cfg.settings.NOTIFICATION_RETENTION_SECONDS = 86400
    cfg.settings.LOGIN_ATTEMPT_RETENTION_SECONDS = 86400
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.NOTIFICATION_RETENTION_SECONDS = orig_n
        cfg.settings.LOGIN_ATTEMPT_RETENTION_SECONDS = orig_l

    # 1 old-read notification + 1 old login_attempt purged; unread + new kept.
    assert summary["notifications"] == 1, summary
    assert summary["login_attempts"] == 1, summary
    titles = {n.title for n in db_session.query(Notification).all()}
    assert titles == {"new-read", "unread"}, titles
    identifiers = {a.identifier for a in db_session.query(LoginAttempt).all()}
    assert identifiers == {"+212000000002"}, identifiers


def test_retention_zero_disables_purge(client, db_session):
    from app.services.retention_service import RetentionService
    from app.core import config as cfg
    from app.core.security import hash_password
    from app.models.user import User
    u = User(name="R2", phone="0990003202", password_hash=hash_password("SuperSecret1"),
             role="patient", status="active", token_version=0)
    db_session.add(u); db_session.flush()
    old = datetime.now(timezone.utc) - timedelta(days=400)
    db_session.add(Notification(user_id=u.id, type="x", title="t", message="m",
                                is_read=True, created_at=old))
    db_session.commit()
    orig = cfg.settings.NOTIFICATION_RETENTION_SECONDS
    cfg.settings.NOTIFICATION_RETENTION_SECONDS = 0
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.NOTIFICATION_RETENTION_SECONDS = orig
    assert summary["notifications"] == 0
    assert db_session.query(Notification).count() == 1


def test_health_live_returns_ok(client):
    r = client.get("/health/live")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"


def test_metrics_endpoint_exposes_request_counters(client):
    # generate some traffic
    for _ in range(3):
        client.get("/health/live")
    r = client.get("/metrics")
    assert r.status_code == 200
    assert "http_requests_total" in r.text
    assert "http_request_duration_seconds" in r.text


def test_request_id_is_propagated(client):
    r = client.get("/health/live", headers={"X-Request-ID": "fixed-id-abc"})
    assert r.headers.get("X-Request-ID") == "fixed-id-abc"


def test_readiness_detects_stale_migration_head(client, db_session, monkeypatch):
    """Regression: readiness must honestly 503 when the DB head is not expected.

    Phase 14 (O7): the expected head is read dynamically from the Alembic
    ScriptDirectory via health_service._expected_heads. Patch THAT to return a
    bogus head; readiness must 503.
    """
    import app.services.health_service as hs
    monkeypatch.setattr(hs, "_expected_heads", lambda: {"zzzz-not-a-real-head"})
    # The SQLite test DB has no alembic_version table, so migration_ok returns
    # False (error) -> readiness 503. Either way, a stale/missing head MUST
    # yield non-200.
    r = client.get("/health/ready")
    assert r.status_code == 503, r.text


def test_structured_log_carries_request_id(client, caplog):
    """Every request log line carries the correlation id."""
    import json
    import logging
    caplog.set_level(logging.INFO, logger="app.request")
    client.get("/health/live", headers={"X-Request-ID": "cap-id-999"})
    matches = [
        r for r in caplog.records
        if r.getMessage() == "request" and getattr(r, "path", None) == "/health/live"
    ]
    assert matches, "no request log record captured"
    assert getattr(matches[-1], "request_id", None) == "cap-id-999"
    assert getattr(matches[-1], "status_code", None) == 200
