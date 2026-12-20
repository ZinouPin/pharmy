"""Refresh token tests: rotation, reuse detection, expiry, logout, suspension."""
from datetime import datetime, timedelta, timezone

from app.core.config import settings
from app.core.security import hash_refresh_token, hash_password
from app.models.audit_log import AuditLog
from app.models.refresh_session import RefreshSession
from app.models.user import User
from app.repositories.user_repository import UserRepository
from app.services.refresh_token_service import RefreshTokenService

from tests.conftest import make_phone


def _register_patient(client, phone: str | None = None) -> str:
    p = phone or make_phone()
    r = client.post(
        "/auth/register",
        json={"name": "Test", "phone": p, "password": "SuperSecret1", "role": "patient"},
    )
    assert r.status_code == 201, r.text
    return p


def _login_returning_cookies(client, phone: str):
    r = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    assert r.status_code == 200, r.text
    return r.json()["access_token"], r.cookies


def _cookie_value(cookies, name: str | None = None) -> str | None:
    key = name or settings.REFRESH_COOKIE_NAME
    return cookies.get(key, default=None) if hasattr(cookies, 'get') else None


# ------------------------------------------------------------------
# Login creates refresh cookie + DB session
# ------------------------------------------------------------------

def test_login_sets_refresh_cookie(client):
    phone = _register_patient(client)
    r = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    assert r.status_code == 200
    cookie_val = _cookie_value(r.cookies)
    assert cookie_val is not None
    assert cookie_val.startswith("phr_")


def test_login_creates_refresh_session_in_db(client, db_session):
    phone = _register_patient(client)
    client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    rows = db_session.query(RefreshSession).all()
    assert len(rows) == 1
    assert rows[0].user_id is not None
    assert rows[0].token_hash is not None
    assert rows[0].revoked_at is None


# ------------------------------------------------------------------
# Refresh returns new access token + rotates cookie
# ------------------------------------------------------------------

def test_refresh_returns_new_access_token(client):
    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    old_cookie = _cookie_value(cookies)

    r = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: old_cookie})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["token_type"] == "bearer"
    assert len(body["access_token"]) > 20

    new_cookie = _cookie_value(r.cookies)
    assert new_cookie is not None
    assert new_cookie != old_cookie


def test_refresh_new_token_is_valid(client):
    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    old_cookie = _cookie_value(cookies)

    r = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: old_cookie})
    assert r.status_code == 200, r.text
    new_token = r.json()["access_token"]

    # New token should be accepted by a protected endpoint
    r2 = client.post("/auth/logout-all", headers={"Authorization": f"Bearer {new_token}"})
    assert r2.status_code == 200


def test_refresh_rotates_in_db(client, db_session):
    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    old_cookie = _cookie_value(cookies)

    r = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: old_cookie})
    assert r.status_code == 200

    # Old session should be revoked with a replacement pointer
    old_hash = hash_refresh_token(old_cookie)
    old_session = db_session.query(RefreshSession).filter(
        RefreshSession.token_hash == old_hash
    ).first()
    assert old_session is not None
    assert old_session.revoked_at is not None
    assert old_session.replaced_by_id is not None

    # There should be exactly 2 sessions (old + new)
    count = db_session.query(RefreshSession).count()
    assert count == 2


# ------------------------------------------------------------------
# Reuse detection
# ------------------------------------------------------------------

def test_reuse_of_revoked_token_revokes_all(client, db_session):
    phone = _register_patient(client)
    _, c1 = _login_returning_cookies(client, phone)
    _, c2 = _login_returning_cookies(client, phone)
    _, c3 = _login_returning_cookies(client, phone)

    old_cookie = _cookie_value(c1)

    # Use the first cookie successfully (rotates it)
    r = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: old_cookie})
    assert r.status_code == 200

    # Use the SAME old cookie again — reuse detected
    r2 = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: old_cookie})
    assert r2.status_code == 401, r2.text
    assert "revoked" in r2.json()["detail"].lower()

    # ALL sessions for this user should now be revoked
    sessions = db_session.query(RefreshSession).all()
    for s in sessions:
        assert s.revoked_at is not None, f"Session {s.id} not revoked after reuse"


# ------------------------------------------------------------------
# Expired refresh token
# ------------------------------------------------------------------

def test_expired_refresh_token_fails(client, db_session):
    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    # Manually expire the DB row
    hashed = hash_refresh_token(cookie_val)
    session = db_session.query(RefreshSession).filter(
        RefreshSession.token_hash == hashed
    ).first()
    session.expires_at = datetime.now(timezone.utc) - timedelta(hours=1)
    db_session.commit()

    r = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: cookie_val})
    assert r.status_code == 401, r.text
    assert "expired" in r.json()["detail"].lower()


# ------------------------------------------------------------------
# Logout
# ------------------------------------------------------------------

def test_logout_revokes_session(client, db_session):
    phone = _register_patient(client)
    token, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    r = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r.status_code == 200

    # Session should be revoked
    hashed = hash_refresh_token(cookie_val)
    session = db_session.query(RefreshSession).filter(
        RefreshSession.token_hash == hashed
    ).first()
    assert session is not None
    assert session.revoked_at is not None

    # Using the revoked refresh token should fail
    r2 = client.post("/auth/refresh", cookies={settings.REFRESH_COOKIE_NAME: cookie_val})
    assert r2.status_code == 401


# ------------------------------------------------------------------
# Logout-all
# ------------------------------------------------------------------

def test_logout_all_revokes_all_sessions(client, db_session):
    phone = _register_patient(client)
    token1, c1 = _login_returning_cookies(client, phone)
    _, c2 = _login_returning_cookies(client, phone)

    cookie1 = _cookie_value(c1)

    r = client.post(
        "/auth/logout-all",
        cookies={settings.REFRESH_COOKIE_NAME: cookie1},
        headers={"Authorization": f"Bearer {token1}"},
    )
    assert r.status_code == 200

    # All sessions for this user should be revoked
    sessions = db_session.query(RefreshSession).all()
    for s in sessions:
        assert s.revoked_at is not None


# ------------------------------------------------------------------
# Suspended user
# ------------------------------------------------------------------

def test_suspended_user_cannot_refresh(client, db_session):
    phone = make_phone()
    user = User(
        name="Suspended",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    _, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    # Suspend directly
    user.status = "suspended"
    db_session.commit()

    r = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
    )
    assert r.status_code == 403, r.text
    assert "suspended" in r.json()["detail"].lower()


# ------------------------------------------------------------------
# Token version invalidation still works
# ------------------------------------------------------------------

def test_token_version_invalidation_still_works(client, db_session):
    phone = make_phone()
    user = User(
        name="TokenVer",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(user)
    db_session.commit()
    db_session.refresh(user)

    token, _ = _login_returning_cookies(client, phone)

    # Bump token_version (simulating logout-all)
    UserRepository(db_session).increment_token_version(user)
    db_session.commit()

    # Old access token should be rejected (try a protected endpoint)
    r = client.post(
        "/auth/logout-all",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r.status_code == 401


# ------------------------------------------------------------------
# Refresh without cookie
# ------------------------------------------------------------------

def test_refresh_without_cookie_fails(client):
    r = client.post("/auth/refresh")
    assert r.status_code == 401
    assert "No refresh token provided" in r.json()["detail"]


# ------------------------------------------------------------------
# L2: Owner check on revoke_session
# ------------------------------------------------------------------

def test_logout_owner_mismatch_returns_403(client, db_session):
    """User A's refresh cookie presented by User B must be rejected (403),
    and User A's session must remain active."""
    from app.core.security import hash_password
    from app.models.user import User

    phone_a = make_phone()
    phone_b = make_phone()
    u_a = User(name="A", phone=phone_a, password_hash=hash_password("SuperSecret1"),
               role="patient", status="active", token_version=0)
    u_b = User(name="B", phone=phone_b, password_hash=hash_password("SuperSecret1"),
               role="patient", status="active", token_version=0)
    db_session.add_all([u_a, u_b])
    db_session.commit()
    db_session.refresh(u_a)
    db_session.refresh(u_b)

    # User A logs in → gets refresh cookie A + access token A.
    r_a = client.post("/auth/login", json={"phone": phone_a, "password": "SuperSecret1"})
    assert r_a.status_code == 200
    token_a = r_a.json()["access_token"]
    cookie_a = r_a.cookies.get(settings.REFRESH_COOKIE_NAME)

    # User B logs in → gets access token B.
    r_b = client.post("/auth/login", json={"phone": phone_b, "password": "SuperSecret1"})
    assert r_b.status_code == 200
    token_b = r_b.json()["access_token"]

    # User B tries to revoke User A's session using User A's cookie.
    r = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_a},
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert r.status_code == 403, r.text

    # User A's session must still be active.
    r2 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_a},
    )
    assert r2.status_code == 200, "User A's session should remain valid"


def test_logout_no_cookie_succeeds(client, db_session):
    """Logout with a valid access token but no refresh cookie must return
    200 (no-op on the DB) — the caller's local session is cleared regardless."""
    from app.core.security import hash_password
    from app.models.user import User

    phone = make_phone()
    u = User(name="NoCookie", phone=phone, password_hash=hash_password("SuperSecret1"),
             role="patient", status="active", token_version=0)
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)

    token, _ = _login_returning_cookies(client, phone)

    r = client.post(
        "/auth/logout",
        headers={"Authorization": f"Bearer {token}"},
        # No refresh cookie in the request.
    )
    assert r.status_code == 200, r.text


def test_logout_is_idempotent(client, db_session):
    """Two consecutive logout calls with the same cookie must both return 200."""
    phone = _register_patient(client)
    token, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    r1 = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r1.status_code == 200, r1.text

    r2 = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r2.status_code == 200, r2.text


def test_revoked_session_keeps_other_users_sessions_intact(client, db_session):
    """User A's logout must not affect User B's active refresh sessions."""
    from app.core.security import hash_password
    from app.models.user import User

    phone_a = make_phone()
    phone_b = make_phone()
    u_a = User(name="A", phone=phone_a, password_hash=hash_password("SuperSecret1"),
               role="patient", status="active", token_version=0)
    u_b = User(name="B", phone=phone_b, password_hash=hash_password("SuperSecret1"),
               role="patient", status="active", token_version=0)
    db_session.add_all([u_a, u_b])
    db_session.commit()
    db_session.refresh(u_a)
    db_session.refresh(u_b)

    token_a, cookies_a = _login_returning_cookies(client, phone_a)
    cookie_a = _cookie_value(cookies_a)

    token_b, cookies_b = _login_returning_cookies(client, phone_b)
    cookie_b = _cookie_value(cookies_b)

    # User A logs out.
    r = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_a},
        headers={"Authorization": f"Bearer {token_a}"},
    )
    assert r.status_code == 200

    # User B can still refresh.
    r2 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_b},
    )
    assert r2.status_code == 200, "User B's session must survive User A's logout"


# ------------------------------------------------------------------
# H2: Audit events on refresh token paths
# ------------------------------------------------------------------

def _audit_actions(db_session) -> list[str]:
    return [
        row.action
        for row in db_session.query(AuditLog)
        .order_by(AuditLog.created_at)
        .all()
    ]


def test_refresh_success_writes_rotation_audit(client, db_session):
    """Successful refresh rotation writes a 'refresh_token_rotated' audit row."""
    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    r = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
    )
    assert r.status_code == 200, r.text

    actions = _audit_actions(db_session)
    assert "refresh_token_rotated" in actions, (
        f"Expected refresh_token_rotated audit, got {actions}"
    )


def test_refresh_reuse_writes_reuse_audit(client, db_session):
    """Token reuse writes a 'refresh_token_reuse_detected' audit row."""
    phone = _register_patient(client)
    _, c1 = _login_returning_cookies(client, phone)
    _, c2 = _login_returning_cookies(client, phone)
    _, c3 = _login_returning_cookies(client, phone)
    old_cookie = _cookie_value(c1)

    # Rotate once.
    r = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: old_cookie},
    )
    assert r.status_code == 200

    # Reuse → 401 + audit row.
    r2 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: old_cookie},
    )
    assert r2.status_code == 401

    actions = _audit_actions(db_session)
    assert "refresh_token_reuse_detected" in actions


def test_logout_writes_session_revoked_audit(client, db_session):
    """Normal logout writes a 'session_revoked' audit row."""
    phone = _register_patient(client)
    token, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    r = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r.status_code == 200

    actions = _audit_actions(db_session)
    assert "session_revoked" in actions


def test_logout_owner_mismatch_writes_audit(client, db_session):
    """Owner mismatch on logout writes 'session_revoke_owner_mismatch' audit row."""
    from app.core.security import hash_password

    phone_a = make_phone()
    phone_b = make_phone()
    u_a = User(
        name="A", phone=phone_a,
        password_hash=hash_password("SuperSecret1"),
        role="patient", status="active", token_version=0,
    )
    u_b = User(
        name="B", phone=phone_b,
        password_hash=hash_password("SuperSecret1"),
        role="patient", status="active", token_version=0,
    )
    db_session.add_all([u_a, u_b])
    db_session.commit()
    db_session.refresh(u_a)
    db_session.refresh(u_b)

    r_a = client.post(
        "/auth/login",
        json={"phone": phone_a, "password": "SuperSecret1"},
    )
    assert r_a.status_code == 200
    token_a = r_a.json()["access_token"]
    cookie_a = r_a.cookies.get(settings.REFRESH_COOKIE_NAME)

    r_b = client.post(
        "/auth/login",
        json={"phone": phone_b, "password": "SuperSecret1"},
    )
    assert r_b.status_code == 200
    token_b = r_b.json()["access_token"]

    # User B tries to revoke User A's session.
    r = client.post(
        "/auth/logout",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_a},
        headers={"Authorization": f"Bearer {token_b}"},
    )
    assert r.status_code == 403

    actions = _audit_actions(db_session)
    assert "session_revoke_owner_mismatch" in actions


def test_logout_all_writes_all_sessions_revoked_audit(client, db_session):
    """Logout-all writes 'all_sessions_revoked' audit row."""
    phone = _register_patient(client)
    token, _ = _login_returning_cookies(client, phone)

    r = client.post(
        "/auth/logout-all",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert r.status_code == 200

    actions = _audit_actions(db_session)
    assert "all_sessions_revoked" in actions
    # The auth service also writes a tokens_invalidated audit row.
    assert "tokens_invalidated" in actions


# ------------------------------------------------------------------
# H3: Refresh rate limiting
# ------------------------------------------------------------------

def test_refresh_under_limit_succeeds(client, monkeypatch):
    """Refresh below the configured limit succeeds normally."""
    from app.services.refresh_rate_limiter import RefreshRateLimiter
    monkeypatch.setattr(settings, "REFRESH_RATE_LIMIT", 3)
    monkeypatch.setattr(settings, "REFRESH_RATE_WINDOW_SECONDS", 60)
    RefreshRateLimiter._windows.clear()

    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    # Two rotations (each consumes one window slot). The starting session
    # rotation is the 1st, and the next is the 2nd — both below the limit.
    r = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
    )
    assert r.status_code == 200, r.text
    new_cookie = _cookie_value(r.cookies)
    r2 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: new_cookie},
    )
    assert r2.status_code == 200, r2.text


def test_refresh_over_limit_returns_429(client, monkeypatch):
    """Refresh above the configured limit returns 429 Too Many Requests."""
    from app.services.refresh_rate_limiter import RefreshRateLimiter
    monkeypatch.setattr(settings, "REFRESH_RATE_LIMIT", 2)
    monkeypatch.setattr(settings, "REFRESH_RATE_WINDOW_SECONDS", 60)
    RefreshRateLimiter._windows.clear()  # reset state from other tests

    phone = _register_patient(client)
    _, cookies = _login_returning_cookies(client, phone)
    cookie_val = _cookie_value(cookies)

    # First two succeed.
    r = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
    )
    assert r.status_code == 200
    new_cookie = _cookie_value(r.cookies)
    r2 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: new_cookie},
    )
    assert r2.status_code == 200
    next_cookie = _cookie_value(r2.cookies)

    # Third refresh is over the limit.
    r3 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: next_cookie},
    )
    assert r3.status_code == 429, r3.text
    assert "Retry-After" in r3.headers
    assert "Too many refresh attempts" in r3.json()["detail"]


def test_refresh_rate_limit_keys_by_ip(monkeypatch):
    """Different IPs are tracked independently (best-effort in-memory test)."""
    from app.services.refresh_rate_limiter import RefreshRateLimiter
    monkeypatch.setattr(settings, "REFRESH_RATE_LIMIT", 1)
    monkeypatch.setattr(settings, "REFRESH_RATE_WINDOW_SECONDS", 60)
    RefreshRateLimiter._windows.clear()

    # First IP: 1 request → succeeds, 2nd request → 429.
    RefreshRateLimiter.check("ip-A")
    import pytest as _pytest
    with _pytest.raises(Exception):
        RefreshRateLimiter.check("ip-A")

    # Different IP: independent window.
    # (No exception expected — different key.)
    RefreshRateLimiter.check("ip-B")


# ------------------------------------------------------------------
# Remember-me: persistent vs session refresh cookie
# ------------------------------------------------------------------

def _set_cookie_header(response) -> str:
    return response.headers.get("set-cookie", "")


def test_login_default_is_persistent_cookie(client):
    """Omitting `remember` preserves the historical behavior (Max-Age set)."""
    phone = _register_patient(client)
    r = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    assert r.status_code == 200, r.text
    header = _set_cookie_header(r).lower()
    assert "httponly" in header
    assert "max-age=" in header


def test_login_remember_true_sets_persistent_cookie(client):
    phone = _register_patient(client)
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1", "remember": True},
    )
    assert r.status_code == 200, r.text
    assert "max-age=" in _set_cookie_header(r).lower()


def test_login_remember_false_sets_session_cookie(client):
    """Remember OFF: cookie without Max-Age/Expires dies with the browser."""
    phone = _register_patient(client)
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1", "remember": False},
    )
    assert r.status_code == 200, r.text
    header = _set_cookie_header(r).lower()
    assert "httponly" in header  # still HttpOnly
    assert "max-age=" not in header
    assert "expires=" not in header


def test_session_cookie_still_refreshes_within_session(client):
    """The session cookie is a fully valid refresh token while it lives."""
    phone = _register_patient(client)
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1", "remember": False},
    )
    assert r.status_code == 200, r.text
    cookie_val = _cookie_value(r.cookies)
    assert cookie_val is not None
    r2 = client.post(
        "/auth/refresh",
        cookies={settings.REFRESH_COOKIE_NAME: cookie_val},
    )
    assert r2.status_code == 200, r2.text
    assert "access_token" in r2.json()
