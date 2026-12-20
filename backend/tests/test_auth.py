"""Authentication tests: register, login, invalid login (Objective 8)."""
from app.models.user import User

from tests.conftest import make_phone


def test_register_patient_creates_active_user(client):
    r = client.post(
        "/auth/register",
        json={
            "name": "Alice",
            "phone": make_phone(),
            "password": "SuperSecret1",
            "role": "patient",
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["role"] == "patient"
    assert body["status"] == "active"
    assert "password" not in str(body)


def test_register_duplicate_phone_conflicts(client):
    payload = {
        "name": "Bob",
        "phone": make_phone(),
        "password": "SuperSecret1",
        "role": "patient",
    }
    assert client.post("/auth/register", json=payload).status_code == 201
    r2 = client.post("/auth/register", json=payload)
    assert r2.status_code == 409


def test_register_rejects_invalid_phone_format(client):
    r = client.post(
        "/auth/register",
        json={
            "name": "Bob",
            "phone": "not-a-phone",
            "password": "SuperSecret1",
            "role": "patient",
        },
    )
    assert r.status_code == 422


def test_login_success_returns_token(client):
    phone = make_phone()
    client.post(
        "/auth/register",
        json={
            "name": "Carol",
            "phone": phone,
            "password": "SuperSecret1",
            "role": "patient",
        },
    )
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1"},
    )
    assert r.status_code == 200
    assert r.json()["token_type"] == "bearer"
    assert r.json()["access_token"]


def test_login_invalid_credentials_rejected(client):
    phone = make_phone()
    client.post(
        "/auth/register",
        json={
            "name": "Dave",
            "phone": phone,
            "password": "SuperSecret1",
            "role": "patient",
        },
    )
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "WrongPassword1"},
    )
    assert r.status_code == 401
    assert "Invalid phone or password" in r.json()["detail"]


def test_login_unknown_phone_rejected(client):
    r = client.post(
        "/auth/login",
        json={"phone": make_phone(), "password": "SuperSecret1"},
    )
    assert r.status_code == 401
