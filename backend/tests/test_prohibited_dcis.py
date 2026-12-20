"""Tests for prohibited DCI business rule — Medication mode only.

Covers:
- All 16 prohibited DCIs rejected (including case/whitespace variations)
- Brand -> DCI resolution flow (commercial name not in list, but DCI is)
- Allowed medications pass
- Prescription mode is NOT affected
- Normalization
"""
from __future__ import annotations

import io
from unittest import mock

import pytest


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


# The 16 prohibited DCIs as defined in the single source of truth.
PROHIBITED = [
    "pregabaline",
    "tramadol",
    "trihexyphenidyle",
    "clonazepam",
    "zolpidem",
    "buprenorphine",
    "clorazepate dipotassique",
    "midazolam",
    "bromazepam",
    "phenobarbital",
    "lorazepam",
    "prazepam",
    "chlordiazepoxide",
    "diazepam",
    "flunitrazepam",
    "nitrazepam",
]


def test_prohibited_dcis_single_source():
    """The prohibited list is defined in one place and has exactly 16 entries."""
    from app.core.prohibited_dcis import PROHIBITED_DCIS

    assert len(PROHIBITED_DCIS) == 16
    # All are normalized lowercased
    for raw in PROHIBITED:
        from app.core.prohibited_dcis import normalize_dci

        assert normalize_dci(raw) in PROHIBITED_DCIS


def test_normalization_handles_case_and_whitespace():
    from app.core.prohibited_dcis import is_prohibited_dci

    assert is_prohibited_dci("Diazepam") is True
    assert is_prohibited_dci("DIAZEPAM") is True
    assert is_prohibited_dci(" diazepam ") is True
    assert is_prohibited_dci("  clorazepate   dipotassique  ") is True
    assert is_prohibited_dci("CLORAZEPATE DIPOTASSIQUE") is True
    # Not prohibited
    assert is_prohibited_dci("paracetamol") is False
    assert is_prohibited_dci("") is False
    assert is_prohibited_dci("UNKNOWN") is False


def test_is_prohibited_handles_combination_products():
    from app.core.prohibited_dcis import is_prohibited_dci

    # Combination product containing a prohibited DCI should be rejected
    assert is_prohibited_dci("paracetamol, diazepam") is True
    assert is_prohibited_dci("tramadol + paracetamol") is True
    assert is_prohibited_dci("paracetamol / ibuprofen") is False


@pytest.mark.parametrize("dci", PROHIBITED)
def test_every_prohibited_dci_is_rejected(client, db_session, monkeypatch, dci):
    """Every prohibited DCI must be rejected with 422 'not accepted'."""
    from app.services import medication_request_service as svc

    phone = f"0990009{abs(hash(dci)) % 9000:04d}"
    # Ensure unique phone per parametrized run (hash may collide, but ok for test)
    # Use a counter fallback via dci index
    # We'll use a simple deterministic phone based on dci
    # To avoid collisions, use the parametrized index via request
    # For simplicity, use a fixed prefix + dci hash truncated
    # We need a valid phone 0XXXXXXXXX - ensure it's 10 digits
    # Use a dict to map dci to phone
    # Instead, use a simple counter via monkeypatch - easier: use a fixed phone and clean DB?
    # We'll just use a unique phone per dci by using the dci's index in PROHIBITED
    idx = PROHIBITED.index(dci)
    phone = f"09900{9500+idx:05d}"  # 099009500-099009515

    # Clean up from previous runs if any (should be isolated per test DB)
    patient, h = _create_patient_and_login(client, db_session, phone)

    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.return_value = dci
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)

    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 422, f"dci={dci} expected 422, got {r.status_code} {r.text}"
    assert "not accepted" in r.json()["detail"].lower()
    # No row created
    from app.models.medication_request import MedicationRequest

    assert db_session.query(MedicationRequest).count() == 0


@pytest.mark.parametrize(
    "dci_variant",
    ["Diazepam", "DIAZEPAM", " diazepam ", "  Clorazepate   Dipotassique ", "TRAMADOL"],
)
def test_prohibited_variations_are_rejected(client, db_session, monkeypatch, dci_variant):
    """Case/whitespace variations must still be rejected."""
    from app.services import medication_request_service as svc

    phone = "0990009200"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.return_value = dci_variant
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 422
    assert "not accepted" in r.json()["detail"].lower()


def test_brand_name_resolves_to_prohibited_dci_is_rejected(client, db_session, monkeypatch):
    """Commercial brand 'Valium' not in list, but its DCI diazepam is prohibited -> reject."""
    from app.services import medication_request_service as svc

    phone = "0990009300"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.return_value = True
    # AI detects box name "Valium" but resolves DCI to "diazepam"
    fake.detect_dci.return_value = "diazepam"
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)

    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 422
    assert "not accepted" in r.json()["detail"].lower()


def test_brand_with_prohibited_dci_via_different_brand(client, db_session, monkeypatch):
    """Another brand example: Lyrica -> pregabaline -> reject."""
    from app.services import medication_request_service as svc

    phone = "0990009301"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.return_value = "pregabaline"
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 422
    assert "not accepted" in r.json()["detail"].lower()


def test_allowed_medication_passes(client, db_session, monkeypatch):
    """A medication whose DCI is NOT in the prohibited list must succeed."""
    from app.services import medication_request_service as svc

    phone = "0990009400"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.return_value = "paracetamol"
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["request_type"] == "medication"


def test_allowed_medication_with_unknown_dci_passes(client, db_session, monkeypatch):
    """If AI returns UNKNOWN / empty, the request should pass (fail-open for unknown)."""
    from app.services import medication_request_service as svc

    phone = "0990009401"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.return_value = "UNKNOWN"
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 201, r.text


def test_prohibited_check_not_applied_to_prescription(client, db_session, monkeypatch):
    """Prescription mode must NOT be affected, even if DCI would be prohibited."""
    from app.services import medication_request_service as svc

    phone = "0990009500"
    patient, h = _create_patient_and_login(client, db_session, phone)
    # Even if we mock a provider that would say diazepam, prescription should pass
    # because the prohibited check is Medication-only. The prescription flow
    # does not call the medication provider at all (request_type=prescription).
    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.return_value = "diazepam"
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    # Prescription request — should be 201 regardless of mock
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "prescription"},
    )
    assert r.status_code == 201, r.text
    assert r.json()["request_type"] == "prescription"


def test_dci_provider_error_surfaces_as_503(client, db_session, monkeypatch):
    """If DCI detection raises MedicationValidationError, it should be 503."""
    from app.services import medication_request_service as svc
    from app.services.medication_validation import MedicationValidationError

    phone = "0990009600"
    patient, h = _create_patient_and_login(client, db_session, phone)
    fake = mock.MagicMock()
    fake.validate.return_value = True
    fake.detect_dci.side_effect = MedicationValidationError("timeout")
    monkeypatch.setattr(svc, "get_medication_provider", lambda: fake)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"wilaya_codes": ["19"], "request_type": "medication"},
    )
    assert r.status_code == 503
    assert "try again" in r.json()["detail"].lower()


def test_parse_dci_handles_common_shapes():
    from app.services.medication_validation import _parse_dci

    assert _parse_dci("diazepam") == "diazepam"
    assert _parse_dci("  DIAZEPAM  ") == "DIAZEPAM"
    assert _parse_dci('"diazepam"') == "diazepam"
    assert _parse_dci("UNKNOWN") == ""
    assert _parse_dci("") == ""
    assert _parse_dci("  \n  ") == ""
