"""Password policy tests (length-only: >= 7 chars, no composition rules).

Covers every creation-time enforcement point:
  * POST /auth/register (UserRegister schema)
  * POST /auth/register/pharmacist (router Form + service PASSWORD_MIN)
  * scripts/reset_password.py::_validate_password (operator reset flow)

Unchanged by design: login accepts min_length=1 (must not lock out
existing passwords), bcrypt hashing, sessions, rate limiting.
"""
import io

import pytest

from tests.conftest import make_phone


def _register(client, password: str, phone: str | None = None):
    return client.post(
        "/auth/register",
        json={
            "name": "Policy User",
            "phone": phone or make_phone(),
            "password": password,
            "role": "patient",
        },
    )


# --- patient registration (UserRegister schema) ---


def test_register_accepts_exactly_7_characters(client):
    assert _register(client, "abcdefg").status_code == 201


def test_register_rejects_6_characters(client):
    assert _register(client, "abcdef").status_code == 422


def test_register_rejects_3_characters(client):
    assert _register(client, "abc").status_code == 422


def test_register_accepts_lowercase_only(client):
    assert _register(client, "password").status_code == 201


def test_register_accepts_no_uppercase(client):
    assert _register(client, "password1").status_code == 201


def test_register_accepts_no_digit(client):
    assert _register(client, "Password").status_code == 201


def test_register_accepts_numbers_only(client):
    assert _register(client, "1234567").status_code == 201


def test_register_rejects_short_numbers_only(client):
    assert _register(client, "123456").status_code == 422


def test_register_accepts_symbols(client):
    assert _register(client, "bonjour!").status_code == 201


def test_register_accepts_long_mixed_password(client):
    assert _register(client, "Sup3r-Secret-Pharmy!").status_code == 201


def test_registered_weak_password_can_login(client):
    """Hashing + auth flow work end-to-end for a policy-minimal password."""
    phone = make_phone()
    assert _register(client, "abcdefg", phone).status_code == 201
    r = client.post("/auth/login", json={"phone": phone, "password": "abcdefg"})
    assert r.status_code == 200, r.text
    assert r.json()["access_token"]


# --- pharmacist registration (router Form + service floor) ---


def _register_pharmacist(client, password: str, phone: str):
    pdf = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n" + b"\x00" * 50
    return client.post(
        "/auth/register/pharmacist",
        data={
            "name": "PH",
            "phone": phone,
            "password": password,
            "pharmacy_name": "X",
            "pharmacy_address": "Y",
            "wilaya_codes": ["19"],
        },
        files={"proof_document": ("p.pdf", io.BytesIO(pdf), "application/pdf")},
    )


def test_pharmacist_register_accepts_7_char_lowercase(client):
    assert _register_pharmacist(client, "abcdefg", make_phone()).status_code == 201


def test_pharmacist_register_rejects_6_characters(client):
    assert _register_pharmacist(client, "abcdef", make_phone()).status_code == 422


# --- operator reset script ---


def test_reset_script_accepts_new_policy():
    from scripts.reset_password import _validate_password

    # Must not raise.
    for pw in ("abcdefg", "password", "1234567", "bonjour!", "Password", "pharmyxx"):
        _validate_password(pw)


def test_reset_script_rejects_short_password():
    from scripts.reset_password import _validate_password

    for pw in ("abc", "abcdef", "123456", ""):
        with pytest.raises(SystemExit):
            _validate_password(pw)
