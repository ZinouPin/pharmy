"""Lockout-priming tests (Phase 14 O5).

Proves the H1 fix: a successful login resets the failure history so a victim's
later typo can't be made to lock them out by an attacker who primed the window.
"""
import pytest


@pytest.fixture
def tight_limits(monkeypatch):
    """LOGIN_MAX_EMAIL_FAILURES=3 for the duration of the test."""
    from app.core import config as cfg
    monkeypatch.setattr(cfg.settings, "LOGIN_MAX_EMAIL_FAILURES", 3)
    monkeypatch.setattr(cfg.settings, "LOGIN_MAX_IP_FAILURES", 100)


def _register(client, phone):
    r = client.post("/auth/register", json={
        "name": "V", "phone": phone, "password": "SuperSecret1", "role": "patient",
    })
    assert r.status_code == 201, r.text


def _fail(client, phone, ip):
    r = client.post("/auth/login",
                    json={"phone": phone, "password": "Wrong"},
                    headers={"x-forwarded-for": ip})
    return r.status_code


def _ok(client, phone, ip):
    r = client.post("/auth/login",
                    json={"phone": phone, "password": "SuperSecret1"},
                    headers={"x-forwarded-for": ip})
    return r.status_code


def test_successful_login_resets_failure_history(client, db_session, tight_limits):
    """Attacker primes N-1 failures; victim logs in OK; history resets so a
    subsequent single typo does NOT lock the account (Phase 14 O5)."""
    phone = "0990003301"
    _register(client, phone)

    # Attacker: N-1 = 2 failures (under the threshold of 3).
    assert _fail(client, phone, "10.0.0.1") == 401
    assert _fail(client, phone, "10.0.0.2") == 401

    # Victim logs in successfully.
    assert _ok(client, phone, "10.0.0.3") == 200

    # Victim typo. BEFORE the fix: counter still shows 2 prior fails + this 1
    # = 3 -> immediate lockout. AFTER the fix: the successful login reset the
    # counter, so this is fail #1 of a fresh window -> 401, NOT 423.
    assert _fail(client, phone, "10.0.0.4") == 401, (
        "victim locked out by primed failures — H1 bug present"
    )

    # And the victim can still log in immediately after the typo.
    assert _ok(client, phone, "10.0.0.5") == 200


def test_repeated_failures_still_lock(client, db_session, tight_limits):
    """The lockout itself still works after the reset fix."""
    phone = "0990003302"
    _register(client, phone)
    for i in range(3):
        assert _fail(client, phone, f"9.9.9.{i}") == 401
    # 4th attempt, even correct password, must be locked.
    assert _ok(client, phone, "9.9.9.99") == 423
