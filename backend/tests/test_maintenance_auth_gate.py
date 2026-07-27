"""Maintenance-mode gate on the public auth surface (issue: 'when I enable
maintenance, other users can still join').

Covers the five auth endpoints that an unauthenticated visitor can reach:
  * POST /auth/register
  * POST /auth/register/pharmacist
  * POST /auth/login
  * POST /auth/login/oauth
  * POST /auth/refresh

Each must return 503 'Platform is in maintenance mode' when the flag is on,
and the existing endpoints (login, register, refresh) must work again the
moment an admin disables maintenance.

Endpoints that MUST stay open during maintenance (regression-guarded):
  * GET  /auth/me            — already-logged-in SPAs need to know they
                               are still authenticated so they route to
                               /maintenance, not /login
  * POST /auth/logout        — a user can always cleanly sign out
  * POST /auth/logout-all    — same
  * GET  /health/ready       — the /maintenance page polls for recovery
  * admin/maintenance/{enable,disable,status} — admin's own escape hatch
"""
import pytest


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def _enable_maintenance(db_session) -> None:
    from app.services.maintenance_service import MaintenanceService

    MaintenanceService(db_session).enable_maintenance(actor_id=None)


def _disable_maintenance(db_session) -> None:
    from app.services.maintenance_service import MaintenanceService

    MaintenanceService(db_session).disable_maintenance(actor_id=None)


def _is_maintenance_off(db_session) -> bool:
    from app.services.maintenance_service import MaintenanceService

    return not MaintenanceService(db_session).is_enabled()


@pytest.fixture()
def maintenance_on(db_session):
    _enable_maintenance(db_session)
    yield
    # Best-effort cleanup so a failing test doesn't leak state to the next
    # test in the same module. Safe to call when the flag is already off
    # (just re-writes the row).
    _disable_maintenance(db_session)


# ---------------------------------------------------------------------------
# BLOCKED during maintenance
# ---------------------------------------------------------------------------


def test_login_blocked_in_maintenance(client, db_session, maintenance_on):
    """A registered patient who tries to log in while maintenance is on
    must get 503 — not a 200 with a valid access token."""
    from app.core.security import hash_password
    from app.models.user import User

    db_session.add(
        User(
            name="Pat",
            phone="0990000001",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
    )
    db_session.commit()

    r = client.post(
        "/auth/login",
        json={"phone": "0990000001", "password": "SuperSecret1"},
    )
    assert r.status_code == 503, r.text
    assert r.json()["detail"] == "Platform is in maintenance mode"


def test_register_blocked_in_maintenance(client, db_session, maintenance_on):
    """A public visitor who tries to register while maintenance is on
    must get 503, not 201."""
    r = client.post(
        "/auth/register",
        json={
            "name": "Newcomer",
            "phone": "0990000002",
            "password": "SuperSecret1",
        },
    )
    assert r.status_code == 503, r.text
    assert r.json()["detail"] == "Platform is in maintenance mode"

    # The user must NOT have been created.
    from app.models.user import User

    assert db_session.query(User).filter_by(phone="0990000002").first() is None


def test_register_pharmacist_blocked_in_maintenance(
    client, db_session, maintenance_on
):
    """A public visitor who tries to register a pharmacist while
    maintenance is on must get 503."""
    from io import BytesIO

    png = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200
    r = client.post(
        "/auth/register/pharmacist",
        data={
            "name": "Newcomer",
            "phone": "0990000003",
            "password": "SuperSecret1",
            "pharmacy_name": "Pharm",
            "pharmacy_address": "Addr",
            "wilaya_codes": ["19"],
        },
        files={"proof_document": ("x.png", BytesIO(png), "image/png")},
    )
    assert r.status_code == 503, r.text
    assert r.json()["detail"] == "Platform is in maintenance mode"


def test_refresh_blocked_in_maintenance(client, db_session):
    """A logged-in patient whose silent refresh fires while maintenance
    is on must get 503 — NOT a fresh access token that keeps the SPA
    running. This is the central bug: without this gate, the 15-min
    silent-refresh loop keeps an already-logged-in user authenticated
    even after the admin flips the flag.

    Note: this test deliberately does NOT use the ``maintenance_on``
    fixture — it has to log in BEFORE the gate is up, then enable
    maintenance mid-test. Cleanup is handled in the try/finally so a
    failure doesn't leak the flag to the next test.
    """
    from app.core.security import hash_password
    from app.models.user import User

    db_session.add(
        User(
            name="Pat",
            phone="0990000004",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
    )
    db_session.commit()

    # 1) Log in BEFORE maintenance (the gate was off then, so login works).
    login_r = client.post(
        "/auth/login",
        json={"phone": "0990000004", "password": "SuperSecret1"},
    )
    assert login_r.status_code == 200, login_r.text

    # 2) Now flip maintenance on and try to refresh.
    try:
        _enable_maintenance(db_session)
        r = client.post("/auth/refresh")
        assert r.status_code == 503, r.text
        assert r.json()["detail"] == "Platform is in maintenance mode"
    finally:
        _disable_maintenance(db_session)


def test_login_oauth_blocked_in_maintenance(client, db_session, maintenance_on):
    """The hidden OAuth login endpoint (form-encoded) is also gated."""
    r = client.post(
        "/auth/login/oauth",
        data={"username": "0990000005", "password": "SuperSecret1"},
    )
    assert r.status_code == 503, r.text
    assert r.json()["detail"] == "Platform is in maintenance mode"


# ---------------------------------------------------------------------------
# UNBLOCKED the moment maintenance is disabled (recovery)
# ---------------------------------------------------------------------------


def test_login_allowed_after_admin_disables_maintenance(client, db_session):
    """Sanity: the gate clears the moment maintenance is off."""
    from app.core.security import hash_password
    from app.models.user import User

    db_session.add(
        User(
            name="Pat",
            phone="0990000006",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
    )
    db_session.commit()

    # Maintenance ON → blocked.
    _enable_maintenance(db_session)
    r = client.post(
        "/auth/login",
        json={"phone": "0990000006", "password": "SuperSecret1"},
    )
    assert r.status_code == 503, r.text

    # Admin disables maintenance → next request goes through.
    _disable_maintenance(db_session)
    r2 = client.post(
        "/auth/login",
        json={"phone": "0990000006", "password": "SuperSecret1"},
    )
    assert r2.status_code == 200, r2.text
    assert "access_token" in r2.json()


# ---------------------------------------------------------------------------
# UNGATED on purpose (regression guards)
# ---------------------------------------------------------------------------


def test_get_me_still_works_in_maintenance(client, db_session):
    """``GET /auth/me`` MUST stay open during maintenance. The SPA needs
    to know an already-logged-in user is still authenticated so it can
    route them to ``/maintenance`` instead of ``/login``. Blocking this
    would force every in-flight user to /login on the next page load
    and never show the maintenance screen.

    Note: this test deliberately does NOT use the ``maintenance_on``
    fixture — it has to log in BEFORE the gate is up, then enable
    maintenance mid-test. Cleanup in finally so a failure doesn't leak
    the flag to the next test.
    """
    from app.core.security import hash_password
    from app.models.user import User

    db_session.add(
        User(
            name="Pat",
            phone="0990000007",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
    )
    db_session.commit()

    # Log in while maintenance is OFF (gated path), then enable it.
    login_r = client.post(
        "/auth/login",
        json={"phone": "0990000007", "password": "SuperSecret1"},
    )
    assert login_r.status_code == 200, login_r.text
    h = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    try:
        _enable_maintenance(db_session)
        me = client.get("/auth/me", headers=h)
        assert me.status_code == 200, me.text
        assert me.json()["phone"] == "0990000007"
    finally:
        _disable_maintenance(db_session)


def test_logout_still_works_in_maintenance(client, db_session):
    """``POST /auth/logout`` MUST stay open during maintenance. A user
    can always cleanly sign out.

    Note: does not use the ``maintenance_on`` fixture — logs in first,
    then enables maintenance mid-test. Cleanup in finally.
    """
    from app.core.security import hash_password
    from app.models.user import User

    db_session.add(
        User(
            name="Pat",
            phone="0990000008",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
    )
    db_session.commit()

    login_r = client.post(
        "/auth/login",
        json={"phone": "0990000008", "password": "SuperSecret1"},
    )
    assert login_r.status_code == 200, login_r.text
    h = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    try:
        _enable_maintenance(db_session)
        out = client.post("/auth/logout", headers=h)
        assert out.status_code == 200, out.text
    finally:
        _disable_maintenance(db_session)


def test_admin_can_still_toggle_maintenance_via_admin_endpoint(
    client, db_session
):
    """The admin's escape hatch — flip the flag off from a separate
    session — is the ONLY way out of maintenance for a non-admin. An
    admin can do this by hitting the admin endpoints (which use
    ``Depends(get_current_admin)`` and are NOT auth-flow endpoints)."""
    from app.core.security import hash_password
    from app.models.user import User

    db_session.add(
        User(
            name="Admin",
            phone="0990000009",
            password_hash=hash_password("SuperSecret1"),
            role="admin",
            status="active",
            token_version=0,
        )
    )
    db_session.commit()

    login_r = client.post(
        "/auth/login",
        json={"phone": "0990000009", "password": "SuperSecret1"},
    )
    assert login_r.status_code == 200, login_r.text
    h = {"Authorization": f"Bearer {login_r.json()['access_token']}"}

    _enable_maintenance(db_session)
    r = client.post("/admin/maintenance/disable", headers=h)
    assert r.status_code == 200, r.text
    # Independent confirmation the auth gate is now open.
    assert _is_maintenance_off(db_session)
