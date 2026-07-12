"""Phase 16 M1 — pharmacist login policy regression tests.

A pharmacist whose status is NOT 'approved' must not receive a usable access
token. Covers: approved (login OK), pending (denied), rejected (denied),
suspended (denied), and a patient control (unaffected).
"""
import pytest


def _register_pharmacist(db_session, phone, status):
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.pharmacist_profile import PharmacistProfile
    u = User(name="P", phone=phone, password_hash=hash_password("SuperSecret1"),
             role="pharmacist", status=status, token_version=0)
    db_session.add(u); db_session.flush()
    db_session.add(PharmacistProfile(user_id=u.id, pharmacy_name="X",
                                     pharmacy_address="Y",
                                     proof_document_path="pharmacist_documents/x.pdf"))
    db_session.commit(); db_session.refresh(u)
    return u


def _login(client, phone):
    return client.post("/auth/login",
                       json={"phone": phone, "password": "SuperSecret1"})


def test_approved_pharmacist_can_login(client, db_session):
    _register_pharmacist(db_session, "0990007001", "approved")
    r = _login(client, "0990007001")
    assert r.status_code == 200, r.text
    assert r.json()["access_token"]


def test_pending_pharmacist_cannot_login(client, db_session):
    _register_pharmacist(db_session, "0990007002", "pending")
    r = _login(client, "0990007002")
    # 401 + identical message to a credential failure (no enumeration).
    assert r.status_code == 401, r.text
    assert r.json()["detail"] == "Invalid phone or password"
    assert "access_token" not in r.json()


def test_rejected_pharmacist_cannot_login(client, db_session):
    _register_pharmacist(db_session, "0990007003", "rejected")
    r = _login(client, "0990007003")
    assert r.status_code == 401, r.text
    assert r.json()["detail"] == "Invalid phone or password"
    assert "access_token" not in r.json()


def test_suspended_pharmacist_cannot_login(client, db_session):
    _register_pharmacist(db_session, "0990007004", "suspended")
    r = _login(client, "0990007004")
    # Suspended accounts hit the lockout gate first (423) OR the non-approved
    # gate (401); either way no token is issued.
    assert r.status_code in {401, 423}, r.text
    assert "access_token" not in r.json()


def test_patient_login_unaffected(client, db_session):
    """The new policy must not change patient behavior."""
    from app.core.security import hash_password
    from app.models.user import User
    db_session.add(User(name="Pat", phone="0990007005",
                        password_hash=hash_password("SuperSecret1"),
                        role="patient", status="active", token_version=0))
    db_session.commit()
    r = _login(client, "0990007005")
    assert r.status_code == 200, r.text
    assert r.json()["access_token"]


def test_non_approved_pharmacist_login_no_status_enumeration(client, db_session):
    """The denial message for pending vs rejected vs wrong-password must be
    IDENTICAL so an attacker cannot enumerate account state."""
    _register_pharmacist(db_session, "0990007006", "pending")
    _register_pharmacist(db_session, "0990007007", "rejected")
    r_pend = _login(client, "0990007006")
    r_rej = _login(client, "0990007007")
    # Wrong-password path against the SAME pending account.
    r_wrong = client.post("/auth/login", json={
        "phone": "0990007006", "password": "TotallyWrongPassword"
    })
    assert r_pend.status_code == r_rej.status_code == 401
    # Non-approved denial must look identical to a credential failure.
    assert (
        r_pend.json()["detail"]
        == r_rej.json()["detail"]
        == r_wrong.json()["detail"]
        == "Invalid phone or password"
    ), "non-approved pharmacist denial leaks via differing message"
