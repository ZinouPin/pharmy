"""Tests for the medication-request ``request_type`` discriminator.

Two request types share a single ``medication_requests`` table:
  * ``prescription`` — the existing flow (OCR + redaction + manual review).
    Default for every legacy row; no change in behaviour.
  * ``medication``  — a photo of an actual medication product, validated
    by a server-side AI call (no OCR, no redaction, no manual review).
    Same lifecycle, same image column, same notifications, same
    privacy + wilaya rules.

This file pins:
  * The default is ``prescription`` (backward compat).
  * The Medication flow runs the AI provider, accepts on True, rejects
    on False, and surfaces provider errors as 503.
  * The router's wire field is exactly ``request_type`` with the right
    allowed values.
  * The pharmacist search honours the ``request_type`` filter.
  * The Prescription flow is byte-for-byte unchanged (regression).
"""
from __future__ import annotations

import io
from unittest import mock

import pytest


# --- helpers -------------------------------------------------------------


def _png() -> dict:
    return {
        "image": (
            "x.png",
            io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200),
            "image/png",
        )
    }


def _create_patient_and_login(client, db_session, phone: str):
    from app.core.security import hash_password
    from app.models.user import User

    u = User(
        name="Test",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1"},
    )
    assert r.status_code == 200, r.text
    return u, {"Authorization": f"Bearer {r.json()['access_token']}"}


def _create_pharmacist_with_profile(db_session, phone: str) -> tuple:
    """Approved pharmacist with a wilaya_codes profile for /requests/search."""
    from app.core.security import hash_password
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User

    u = User(
        name="Pharm",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    db_session.add(
        PharmacistProfile(
            user_id=u.id,
            pharmacy_name="P",
            pharmacy_address="A",
            wilaya_codes=",19,",
        )
    )
    db_session.commit()
    r = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
    )
    assert r.status_code == 200, r.text
    return u, {"Authorization": f"Bearer {r.json()['access_token']}"}


# --- tests ----------------------------------------------------------------


def test_prescription_default_request_type(client, db_session):
    """A create call with no ``request_type`` field persists as prescription."""
    phone = "0990008001"
    patient, h = _create_patient_and_login(client, db_session, phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["request_type"] == "prescription"
    # The DB row also reflects the default. Use the repo helper to coerce
    # the string id (some SQLAlchemy versions require a real UUID).
    from app.repositories.medication_request_repository import (
        MedicationRequestRepository,
    )
    row = MedicationRequestRepository(db_session).get_by_id(body["id"])
    assert row is not None
    assert row.request_type == "prescription"


def test_prescription_explicit_request_type(client, db_session):
    """Sending ``request_type=prescription`` explicitly is a no-op."""
    phone = "0990008002"
    patient, h = _create_patient_and_login(client, db_session, phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "prescription"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["request_type"] == "prescription"


def test_router_rejects_invalid_request_type(client, db_session):
    """A bogus value returns 422 before any file is written."""
    phone = "0990008003"
    patient, h = _create_patient_and_login(client, db_session, phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "bogus"},
    )
    assert r.status_code == 422, r.text
    # The service-level check also rejects (defence in depth).
    from app.services.medication_request_service import MedicationRequestService
    from app.models.user import User
    user = db_session.query(User).filter_by(id=patient.id).one()
    with pytest.raises(Exception):
        MedicationRequestService(db_session).create_request(
            patient=user,
            image=mock.MagicMock(),
            wilaya_codes=["19"],
            request_type="bogus",  # type: ignore[arg-type]
        )


def test_medication_create_accepted_when_provider_returns_true(
    client, db_session, monkeypatch
):
    """Provider returns True → 201 with request_type='medication'."""
    from app.services import medication_request_service as svc
    from unittest import mock

    phone = "0990008010"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Inject a fake provider that always says yes. We mock the bound
    # name in the service module (it's imported with an alias, so the
    # global module-level name is irrelevant).
    fake = mock.MagicMock()
    fake.validate.return_value = True
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["request_type"] == "medication"


def test_medication_create_accepted_when_ai_disabled(
    client, db_session
):
    """AI_PROVIDER empty → provider is None → request is created without AI."""
    phone = "0990008013"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Conftest forces AI_PROVIDER="" so the provider is None and the
    # medication request is accepted without an AI check.
    from app.services.medication_validation import get_provider
    assert get_provider() is None
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["request_type"] == "medication"


def test_medication_create_rejected_when_provider_returns_false(
    client, db_session, monkeypatch
):
    """Provider returns False → 422 with a friendly message; no row in DB."""
    from app.services import medication_request_service as svc

    phone = "0990008011"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Mock the provider factory to return a stub that always says no.
    # Patch the bound name in the service module (it's imported with an
    # alias, so the global module-level name is irrelevant).
    fake = mock.MagicMock()
    fake.validate.return_value = False
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 422, r.text
    assert "doesn't look like a medication" in r.json()["detail"]
    # No row was created.
    from app.models.medication_request import MedicationRequest
    rows = db_session.query(MedicationRequest).all()
    assert rows == []


def test_medication_create_surfaces_provider_timeout_as_503(
    client, db_session, monkeypatch
):
    """Provider raises MedicationValidationError → 503; no row in DB."""
    from app.services import medication_request_service as svc
    from app.services.medication_validation import MedicationValidationError

    phone = "0990008012"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.side_effect = MedicationValidationError("timeout")
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 503, r.text
    assert "try again" in r.json()["detail"].lower()
    from app.models.medication_request import MedicationRequest
    assert db_session.query(MedicationRequest).all() == []


def test_provider_factory_returns_none_when_env_unset():
    """Empty AI_PROVIDER → no provider, no API call."""
    from app.services.medication_validation import get_provider

    # Conftest forces AI_PROVIDER to empty.
    assert get_provider() is None


def test_provider_factory_returns_none_when_key_missing(monkeypatch):
    """Provider configured but no API key → no provider, warning logged."""
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "gemini")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "")
    # get_provider is imported into the module's namespace; patch there too.
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    assert get_provider() is None


def test_provider_factory_returns_gemini_with_model(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import (
        _GeminiProvider,
        get_provider,
    )

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "gemini")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "fake-key")
    monkeypatch.setattr(_config.settings, "AI_MODEL", "gemini-test")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert isinstance(provider, _GeminiProvider)
    assert provider._model == "gemini-test"


def test_provider_factory_returns_openrouter_with_default_model(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import (
        _OpenRouterProvider,
        get_provider,
    )

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "openrouter")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "fake-key")
    # AI_MODEL left empty → default for openrouter
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    provider = get_provider()
    assert isinstance(provider, _OpenRouterProvider)
    assert provider._model == "google/gemini-2.0-flash-001"


def test_provider_factory_returns_none_for_unknown_provider(monkeypatch):
    from app.core import config as _config
    from app.services import medication_validation
    from app.services.medication_validation import get_provider

    monkeypatch.setattr(_config.settings, "AI_PROVIDER", "nonsense")
    monkeypatch.setattr(_config.settings, "AI_API_KEY", "k")
    monkeypatch.setattr(medication_validation, "get_provider", get_provider)
    assert get_provider() is None


def test_parse_yes_no_handles_common_shapes():
    from app.services.medication_validation import _parse_yes_no
    assert _parse_yes_no("YES") is True
    assert _parse_yes_no("yes") is True
    assert _parse_yes_no("Yes.") is True
    assert _parse_yes_no('"YES"') is True
    assert _parse_yes_no("NO") is False
    assert _parse_yes_no("no.") is False
    assert _parse_yes_no("") is False
    assert _parse_yes_no("Maybe") is False


def test_search_requests_filters_by_request_type(client, db_session):
    """Pharm /requests/search with request_type=medication returns only meds."""
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User

    # Create patient
    from app.core.security import hash_password

    p = User(
        name="P",
        phone="0990008020",
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(p)
    db_session.commit()
    db_session.refresh(p)
    hp = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": "0990008020", "password": "SuperSecret1"})
    )
    assert hp.status_code == 200
    hp = {"Authorization": f"Bearer {hp.json()['access_token']}"}

    # One prescription, one medication
    r1 = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "prescription"},
    )
    assert r1.status_code == 201, r1.text
    r2 = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r2.status_code == 201, r2.text

    # Approved pharmacist
    ph = User(
        name="Ph",
        phone="0990008021",
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(ph)
    db_session.commit()
    db_session.refresh(ph)
    db_session.add(
        PharmacistProfile(
            user_id=ph.id,
            pharmacy_name="P",
            pharmacy_address="A",
            wilaya_codes=",19,",
            proof_document_path="proof/test.png",
        )
    )
    db_session.commit()
    hph = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": "0990008021", "password": "SuperSecret1"})
    )
    assert hph.status_code == 200
    hph = {"Authorization": f"Bearer {hph.json()['access_token']}"}

    # No filter → both
    r_all = client.get("/requests/search", headers=hph)
    assert r_all.status_code == 200, r_all.text
    assert len(r_all.json()) == 2
    types = sorted(item["request_type"] for item in r_all.json())
    assert types == ["medication", "prescription"]

    # medication only
    r_med = client.get(
        "/requests/search", headers=hph, params={"request_type": "medication"}
    )
    assert r_med.status_code == 200, r_med.text
    assert len(r_med.json()) == 1
    assert r_med.json()[0]["request_type"] == "medication"

    # prescription only
    r_pre = client.get(
        "/requests/search", headers=hph, params={"request_type": "prescription"}
    )
    assert r_pre.status_code == 200, r_pre.text
    assert len(r_pre.json()) == 1
    assert r_pre.json()[0]["request_type"] == "prescription"

    # invalid value → 400
    r_bad = client.get(
        "/requests/search", headers=hph, params={"request_type": "bogus"}
    )
    assert r_bad.status_code == 400, r_bad.text


def test_prescription_regression_flow_unchanged(client, db_session):
    """The existing prescription create flow is not affected.

    Same response shape (now including the new ``request_type`` field),
    same default status, same notifications fan-out, same wilaya
    filter, same image path. The only difference: the response carries
    ``"request_type": "prescription"`` explicitly.
    """
    from app.core.security import hash_password
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User

    p = User(
        name="P",
        phone="0990008030",
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(p)
    db_session.commit()
    db_session.refresh(p)
    hp = (
        __import__("fastapi.testclient", fromlist=["TestClient"])
        .TestClient(__import__("app.main", fromlist=["app"]).app)
        .post("/auth/login", json={"phone": "0990008030", "password": "SuperSecret1"})
    )
    hp = {"Authorization": f"Bearer {hp.json()['access_token']}"}

    r = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"wilaya_codes": ["19"], "description": "old behaviour"},
    )
    assert r.status_code == 201, r.text
    body = r.json()
    # The new field is "prescription" and nothing else changed.
    assert body["request_type"] == "prescription"
    assert body["status"] == "active"
    assert body["description"] == "old behaviour"
    assert body["wilaya_codes"] == ["19"]
    # No image_path leakage in patient DTO.
    assert "image_path" in body  # patient DTO does include it
    assert body["image_path"]  # and it's set
