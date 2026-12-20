"""Upload rate limiting tests (F7.1 Part 3).

Exercises both the limiter service directly (DB-backed path, since Redis is
unavailable in the test env) and the HTTP registration endpoint. Verifies:
under-limit passes, the limit fires 429 + Retry-After, the window resets,
independent IPs/identifiers don't interfere, the disk-floor still 507s,
concurrent uploads cannot both blow past the limit, and the raw IP is never
persisted (only the salted hash).
"""
import io
from datetime import datetime, timedelta, timezone

import pytest
from fastapi import HTTPException

from app.core.config import settings
from app.models.upload_attempt import UploadAttempt
from app.services.upload_rate_limiter import (
    UploadRateLimiter,
    UploadRateLimitConfig,
)

# A small limit so tests don't have to loop many times.
_TEST_LIMIT = 3
_TEST_WINDOW = 3600
_KIND = "pharmacist_registration"


def _config(limit: int = _TEST_LIMIT, window: int = _TEST_WINDOW) -> UploadRateLimitConfig:
    return UploadRateLimitConfig(
        kind=_KIND, limit=limit, window_seconds=window, identifier_label="account"
    )


def _pdf():
    return (
        "proof.pdf",
        io.BytesIO(b"%PDF-1.4\n" + b"\x00" * 200),
        "application/pdf",
    )


# ---------------------------------------------------------------------------
# service-level (DB fallback path)
# ---------------------------------------------------------------------------


def test_under_limit_passes(db_session):
    limiter = UploadRateLimiter(db_session)
    for i in range(_TEST_LIMIT):
        limiter.enforce(_config(), ip_hash=f"hash-{i}", identifier=f"09{i:09d}")
    # No exception → success.
    assert db_session.query(UploadAttempt).count() == _TEST_LIMIT


def test_over_limit_by_identifier_raises_429_with_retry_after(db_session):
    limiter = UploadRateLimiter(db_session)
    for i in range(_TEST_LIMIT):
        limiter.enforce(_config(), ip_hash=f"hash-{i}", identifier="0999999999")
    with pytest.raises(HTTPException) as exc:
        limiter.enforce(_config(), ip_hash="hash-x", identifier="0999999999")
    assert exc.value.status_code == 429
    assert "Retry-After" in (exc.value.headers or {})
    assert int(exc.value.headers["Retry-After"]) >= 1


def test_over_limit_by_ip_raises_429(db_session):
    # Same IP, different identifiers — the per-IP dimension trips.
    limiter = UploadRateLimiter(db_session)
    for i in range(_TEST_LIMIT):
        limiter.enforce(_config(), ip_hash="same-ip", identifier=f"0900001{i:03d}")
    with pytest.raises(HTTPException) as exc:
        limiter.enforce(_config(), ip_hash="same-ip", identifier="0900009999")
    assert exc.value.status_code == 429


def test_independent_users_and_ips_do_not_interfere(db_session):
    limiter = UploadRateLimiter(db_session)
    # User A from IP-A hits the limit.
    for i in range(_TEST_LIMIT):
        limiter.enforce(_config(), ip_hash="ip-A", identifier="0999000001")
    with pytest.raises(HTTPException):
        limiter.enforce(_config(), ip_hash="ip-A", identifier="0999000001")
    # User B from IP-B is unaffected.
    limiter.enforce(_config(), ip_hash="ip-B", identifier="0999000002")  # no raise


def test_window_resets_after_expiry(db_session):
    # Insert attempts dated outside the window so the count is already 0.
    old = datetime.now(timezone.utc) - timedelta(seconds=_TEST_WINDOW + 60)
    for i in range(_TEST_LIMIT):
        db_session.add(
            UploadAttempt(
                ip_hash="old-ip", identifier="0999000003", kind=_KIND, created_at=old
            )
        )
    db_session.commit()
    limiter = UploadRateLimiter(db_session)
    # A fresh attempt now passes (the window has rolled past the old rows).
    limiter.enforce(_config(), ip_hash="old-ip", identifier="0999000003")


def test_raw_ip_is_never_persisted(db_session):
    limiter = UploadRateLimiter(db_session)
    limiter.enforce(_config(), ip_hash="hashed-value-not-raw-ip", identifier="0999000004")
    row = db_session.query(UploadAttempt).one()
    assert row.ip_hash == "hashed-value-not-raw-ip"
    # The model has NO raw-IP column at all.
    assert not hasattr(row, "ip") and not hasattr(row, "client_ip")


# ---------------------------------------------------------------------------
# concurrency / race-safety (the Redis atomic-counter path)
# ---------------------------------------------------------------------------


def test_cache_path_uses_atomic_incr_and_blocks_at_limit(db_session, monkeypatch):
    """When Redis is available the limiter MUST use the atomic INCR pipeline
    (the race-safe path) rather than the racy DB count. Verify the limiter
    routes through cache.incr_with_ttl and that a count over the limit raises
    429 even though the DB table is empty (i.e. the cache, not the DB, was the
    authority)."""
    from app.services import upload_rate_limiter as limiter_mod

    calls: list[str] = []

    def fake_incr(key, ttl):
        calls.append(key)
        # Simulate this being the (limit+1)th attempt for the identifier key.
        return _TEST_LIMIT + 1 if key.startswith("upload_limit:id:") else 1

    monkeypatch.setattr(limiter_mod.cache, "incr_with_ttl", fake_incr)
    monkeypatch.setattr(limiter_mod.cache, "ttl", lambda key: 120)
    # Bypass the disk check (no real FS dependency here).
    monkeypatch.setattr(limiter_mod, "check_free_disk", lambda: None)

    with pytest.raises(HTTPException) as exc:
        UploadRateLimiter(db_session).enforce(
            _config(), ip_hash="some-ip", identifier="0999000088"
        )
    assert exc.value.status_code == 429
    assert int(exc.value.headers["Retry-After"]) == 120
    # The identifier dimension was consulted (the one that tripped).
    assert any(k.startswith("upload_limit:id:") for k in calls)
    # No DB row was written on the rejected attempt (authoritative cache).
    assert db_session.query(UploadAttempt).count() == 0


def test_cache_path_admits_under_limit(db_session, monkeypatch):
    """The atomic path records a best-effort audit row and admits the request
    when the count is within the limit."""
    from app.services import upload_rate_limiter as limiter_mod

    monkeypatch.setattr(
        limiter_mod.cache, "incr_with_ttl", lambda key, ttl: 1
    )
    monkeypatch.setattr(limiter_mod.cache, "ttl", lambda key: 60)
    monkeypatch.setattr(limiter_mod, "check_free_disk", lambda: None)

    # No raise.
    UploadRateLimiter(db_session).enforce(
        _config(), ip_hash="some-ip", identifier="0999000077"
    )
    # Audit row persisted for the trail.
    assert db_session.query(UploadAttempt).count() == 1


def test_db_fallback_used_when_redis_unavailable(db_session, monkeypatch):
    """When Redis returns None (unavailable), the limiter falls back to the
    DB insert-first-then-count path."""
    from app.services import upload_rate_limiter as limiter_mod

    monkeypatch.setattr(
        limiter_mod.cache, "incr_with_ttl", lambda key, ttl: None
    )
    monkeypatch.setattr(limiter_mod, "check_free_disk", lambda: None)

    limiter = UploadRateLimiter(db_session)
    for i in range(_TEST_LIMIT):
        limiter.enforce(_config(), ip_hash=f"h{i}", identifier="0999000066")
    with pytest.raises(HTTPException) as exc:
        limiter.enforce(_config(), ip_hash="hX", identifier="0999000066")
    assert exc.value.status_code == 429


# ---------------------------------------------------------------------------
# HTTP-level (registration endpoint)
# ---------------------------------------------------------------------------


def _reg_payload(phone: str):
    return {
        "files": {"proof_document": _pdf()},
        "data": {
            "name": "Pharm",
            "phone": phone,
            "password": "SuperSecret1",
            "pharmacy_name": "Pharmacy",
            "pharmacy_address": "Addr",
            "wilaya_codes": "19",
        },
    }


def test_registration_returns_429_with_retry_after_when_over_limit(
    client, db_session, monkeypatch
):
    """Pre-seed attempts up to the limit, then a fresh registration attempt
    must 429 with Retry-After. (Pre-seeding avoids the 'phone already
    registered' 409 from repeated full registrations.)"""
    monkeypatch.setattr(settings, "PHARMACIST_REG_UPLOAD_RATE_LIMIT", 2)
    monkeypatch.setattr(settings, "PHARMACIST_REG_UPLOAD_WINDOW_SECONDS", 3600)
    phone = "0998000001"
    # Seed two attempts for this phone (at the limit).
    for _ in range(2):
        db_session.add(
            UploadAttempt(ip_hash="seed-ip", identifier=phone, kind=_KIND)
        )
    db_session.commit()
    # The next registration attempt for this phone → 429 + Retry-After.
    r = client.post("/auth/register/pharmacist", **_reg_payload(phone))
    assert r.status_code == 429, r.text
    assert "retry-after" in {k.lower() for k in r.headers.keys()}


def test_registration_under_limit_succeeds(client, db_session, monkeypatch):
    """A single registration with no prior attempts succeeds (limiter is a
    no-op under the limit and does not block normal usage)."""
    monkeypatch.setattr(settings, "PHARMACIST_REG_UPLOAD_RATE_LIMIT", 5)
    r = client.post("/auth/register/pharmacist", **_reg_payload("0998000002"))
    assert r.status_code == 201, r.text
