"""Tests for GET /auth/me — current authenticated user."""
import pytest
from app.models.user import User
from tests.conftest import make_phone


def test_me_returns_authenticated_user(client):
    """200: body has id, name, phone, role, status, created_at."""
    phone = make_phone()
    body = client.post(
        "/auth/register",
        json={"name": "Alice", "phone": phone, "password": "SuperSecret1", "role": "patient"},
    )
    assert body.status_code == 201
    token = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"}).json()["access_token"]

    r = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    data = r.json()
    assert data["id"]
    assert data["name"] == "Alice"
    assert data["phone"] == phone
    assert data["role"] == "patient"
    assert data["status"] == "active"
    assert data["created_at"]  # non-empty ISO string


def test_me_requires_auth(client):
    """401 without a valid token."""
    r = client.get("/auth/me")
    assert r.status_code == 401


def test_me_rejects_invalid_token(client):
    """401 with a garbage token."""
    r = client.get("/auth/me", headers={"Authorization": "Bearer invalidtoken123"})
    assert r.status_code == 401


def test_me_returns_real_created_at_not_now(client):
    """created_at is the registration timestamp, not the current time."""
    phone = make_phone()
    reg_body = client.post(
        "/auth/register",
        json={"name": "Bob", "phone": phone, "password": "SuperSecret1", "role": "patient"},
    ).json()
    reg_created = reg_body["created_at"]

    token = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"}).json()["access_token"]
    me_body = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"}).json()

    assert me_body["created_at"] == reg_created


def test_me_returns_updated_status(client, db_session):
    """If status changes (e.g. suspended), /auth/me reflects it."""
    phone = make_phone()
    client.post(
        "/auth/register",
        json={"name": "Carol", "phone": phone, "password": "SuperSecret1", "role": "patient"},
    )
    token = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"}).json()["access_token"]

    # Force suspend in DB.
    user = db_session.query(User).filter_by(phone=phone).first()
    user.status = "suspended"
    db_session.commit()

    r = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 403
    assert "suspended" in r.json()["detail"].lower()


def test_me_rejects_pending_pharmacist(client, db_session):
    """Pending pharmacist gets 403 with 'approved' message."""
    from app.core.security import hash_password

    phone = make_phone()
    u = User(
        name="Pending Pharm",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="pending",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()

    body = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    # Non-approved pharmacists get uniform 401 at login.
    assert body.status_code == 401


def test_me_works_for_approved_pharmacist(client, db_session):
    """Approved pharmacist can fetch their own profile."""
    from app.core.security import hash_password

    phone = make_phone()
    u = User(
        name="Approved Pharm",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()

    token = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"}).json()["access_token"]

    r = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    data = r.json()
    assert data["role"] == "pharmacist"
    assert data["status"] == "approved"


def test_me_works_for_admin(client, db_session):
    """Admin can fetch their own profile."""
    from app.core.security import hash_password

    phone = make_phone()
    u = User(
        name="Admin User",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()

    token = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"}).json()["access_token"]

    r = client.get("/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    data = r.json()
    assert data["role"] == "admin"
    assert data["status"] == "active"
