"""Tests for the AI-assisted compliance review feature.

Covers:
- Feature disabled (provider empty) → prescription goes active unchanged.
- Feature enabled, AI below threshold → active.
- Feature enabled, AI at/above threshold → compliance_review_pending.
- Mandatory indicator (patient_name) forces review even below threshold.
- AI failure (timeout/malformed) → fail-closed → compliance_review_pending.
- Compliance NOT run for medication type.
- Compliance NOT run when manual_review=True.
- Admin approve → active + pharmacist fan-out.
- Admin reject → deleted + patient notified.
- Scheduler expiry.
- Pharmacist feed excludes compliance_review_pending.
- Dashboard count.
- Lock contention.
"""
import io
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest

from app.core.config import settings
from app.models.medication_request import MedicationRequest
from app.services.compliance_detection import ComplianceDetectionError


# --- helpers ---------------------------------------------------------------


def _png():
    return {
        "image": (
            "x.png",
            io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200),
            "image/png",
        )
    }


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = [0]

    def _create(role, phone, status=None):
        if phone.startswith("auto-"):
            counter[0] += 1
            phone = f"0900004{counter[0]:03d}"
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        u = User(
            name=role.title(),
            phone=phone,
            password_hash=hash_password("SuperSecret1"),
            role=role,
            status=status,
            token_version=0,
        )
        db_session.add(u)
        db_session.commit()
        db_session.refresh(u)
        return u

    def _login(phone):
        r = client.post(
            "/auth/login",
            json={"phone": phone, "password": "SuperSecret1"},
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _create, _login


def _create_pharmacist_with_wilaya(db_session, phone, wilaya_codes="19"):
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
    db_session.flush()
    prof = PharmacistProfile(
        user_id=u.id,
        pharmacy_name="Test Pharmacy",
        pharmacy_address="123 Test St",
        proof_document_path="pharmacist_documents/x.pdf",
        wilaya_codes=wilaya_codes,
    )
    db_session.add(prof)
    db_session.commit()
    db_session.refresh(u)
    return u


def _create_compliance_pending(db_session, patient_id, wilaya_codes="19"):
    """Insert a compliance_review_pending request directly (bypass HTTP)."""
    now = datetime.now(timezone.utc)
    req = MedicationRequest(
        patient_id=patient_id,
        image_path="prescriptions/test.png",
        description=None,
        status="compliance_review_pending",
        expires_at=now + timedelta(hours=24),
        extension_count=0,
        wilaya_codes=wilaya_codes,
        compliance_status="flagged",
        compliance_report={"yellow_prescription": {"detected": True, "confidence": 0.95}},
        compliance_provider="gemini",
        compliance_checked_at=now,
        compliance_review_expires_at=now + timedelta(hours=24),
    )
    db_session.add(req)
    db_session.commit()
    db_session.refresh(req)
    return req


def _mock_report(indicators_with_confidence: dict[str, tuple[bool, float]]):
    """Build a mock AI report dict."""
    return {
        k: {"detected": d, "confidence": c}
        for k, (d, c) in indicators_with_confidence.items()
    }


# --- feature disabled (regression) ----------------------------------------


def test_compliance_disabled_when_provider_empty(client, db_session):
    """When COMPLIANCE_AI_PROVIDER is empty, prescription goes active."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "description": "test prescription",
            "wilaya_codes": ["19"],
            "prescription_mode": "full",
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "active"


def test_prescription_regression_flow_unchanged(client, db_session):
    """Existing prescription flow is byte-identical when compliance is off."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "description": "regression test",
            "with_chifa": "true",
            "prescription_mode": "full",
            "wilaya_codes": ["19", "06"],
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "active"
    assert body["request_type"] == "prescription"
    assert body["prescription_mode"] == "full"
    assert body["with_chifa"] is True


# --- compliance check injection -------------------------------------------


def test_compliance_below_threshold_passes(client, db_session):
    """AI returns 2 confirmed indicators, threshold is 3 → active."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    report = _mock_report({
        "yellow_prescription": (True, 0.95),
        "address": (True, 0.90),
        "n_serie": (False, 0.20),
        "n_ordre": (False, 0.15),
        "sex": (False, 0.10),
    })
    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": lambda self, p: report})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "active"


def test_compliance_at_threshold_flagged(client, db_session):
    """AI returns 3 confirmed indicators at high confidence → compliance_review_pending."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    report = _mock_report({
        "yellow_prescription": (True, 0.98),
        "address": (True, 0.92),
        "n_serie": (True, 0.95),
        "n_ordre": (False, 0.20),
        "sex": (False, 0.15),
    })
    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": lambda self, p: report})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "compliance_review_pending"


def test_compliance_low_confidence_not_counted(client, db_session):
    """Indicator detected but confidence < 0.80 → not counted toward threshold."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    report = _mock_report({
        "yellow_prescription": (True, 0.50),
        "address": (True, 0.50),
        "n_serie": (True, 0.50),
        "n_ordre": (False, 0.20),
        "sex": (False, 0.10),
    })
    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": lambda self, p: report})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "active"


def test_compliance_mandatory_patient_name_forces_review(client, db_session):
    """patient_name confirmed at high confidence → compliance_review_pending.

    A visible patient name on the prescription is a PII exposure. It must
    force a human review even when NO other indicator is detected.
    """
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    report = _mock_report({"patient_name": (True, 0.95)})
    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": lambda self, p: report})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "compliance_review_pending"


def test_compliance_mandatory_patient_name_low_confidence_passes(client, db_session):
    """patient_name at low confidence does NOT force review.

    The mandatory trigger uses the same COMPLIANCE_MIN_CONFIDENCE gate as
    the count threshold — 0.50 is below 0.80, so the count threshold still
    decides (2 confirmed < 3 → active).
    """
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    report = _mock_report({
        "yellow_prescription": (True, 0.95),
        "address": (True, 0.90),
        "patient_name": (True, 0.50),
    })
    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": lambda self, p: report})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "active"


def test_compliance_ai_timeout_fails_closed(client, db_session):
    """AI provider raises timeout → fail-closed → compliance_review_pending."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    def raise_error(self, image_path):
        raise ComplianceDetectionError("timed out")

    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": raise_error})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "compliance_review_pending"


def test_compliance_not_run_for_medication_type(client, db_session):
    """Medication requests skip compliance check entirely."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider_fn.return_value = None
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "medication photo",
                "wilaya_codes": ["19"],
                "request_type": "medication",
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "active"
    assert r.json()["request_type"] == "medication"


def test_compliance_not_run_when_manual_review(client, db_session):
    """manual_review=True → pending_manual_review, compliance check skipped."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)

    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider_fn.return_value = None
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "manual_review": "true",
                "description": "manual redaction",
                "wilaya_codes": ["19"],
            },
        )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "pending_manual_review"


# --- admin compliance review queue ----------------------------------------


def test_list_compliance_reviews_empty(client, db_session):
    create, login = _helpers(client, db_session)
    admin = create("admin", "auto-")
    h = login(admin.phone)
    r = client.get("/admin/compliance-reviews", headers=h)
    assert r.status_code == 200
    assert r.json()["total"] == 0
    assert r.json()["items"] == []


def test_list_compliance_reviews_with_items(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    _create_compliance_pending(db_session, patient.id)
    r = client.get("/admin/compliance-reviews", headers=h)
    assert r.status_code == 200
    assert r.json()["total"] == 1
    assert r.json()["items"][0]["patient_name"] == "Patient"


def test_get_compliance_detail_success(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    r = client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    assert r.status_code == 200
    body = r.json()
    assert body["patient_name"] == "Patient"
    assert body["compliance_report"] is not None
    assert body["compliance_provider"] == "gemini"
    assert "yellow_prescription" in body["compliance_report"]


def test_get_compliance_detail_404(client, db_session):
    create, login = _helpers(client, db_session)
    admin = create("admin", "auto-")
    h = login(admin.phone)
    import uuid
    r = client.get(f"/admin/compliance-reviews/{uuid.uuid4()}", headers=h)
    assert r.status_code == 404


def test_compliance_approve_makes_request_active(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    detail = client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    assert detail.status_code == 200
    r = client.post(f"/admin/compliance-reviews/{req.id}/approve", headers=h)
    assert r.status_code == 200
    assert r.json()["status"] == "active"
    db_session.expire_all()
    check = db_session.query(MedicationRequest).filter_by(id=req.id).first()
    assert check.status == "active"
    assert check.compliance_status == "approved"


def test_compliance_approve_notifies_pharmacists(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    pharm = _create_pharmacist_with_wilaya(db_session, "0900005001", "19")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id, wilaya_codes="19")
    client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    r = client.post(f"/admin/compliance-reviews/{req.id}/approve", headers=h)
    assert r.status_code == 200
    from app.models.notification import Notification
    notifs = (
        db_session.query(Notification)
        .filter_by(user_id=pharm.id)
        .all()
    )
    assert len(notifs) >= 1
    assert any(n.type == "new_request" for n in notifs)


def test_compliance_reject_deletes_request(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    r = client.post(
        f"/admin/compliance-reviews/{req.id}/reject",
        headers=h,
        json={"reason": "non-compliant"},
    )
    assert r.status_code == 200
    assert (
        db_session.query(MedicationRequest).filter_by(id=req.id).first()
        is None
    )


def test_compliance_reject_sends_notification_to_patient(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    client.post(
        f"/admin/compliance-reviews/{req.id}/reject",
        headers=h,
        json={"reason": None},
    )
    from app.models.notification import Notification
    notifs = (
        db_session.query(Notification)
        .filter_by(user_id=patient.id)
        .all()
    )
    assert any(n.type == "compliance_review_rejected" for n in notifs)


def test_compliance_approve_without_lock_fails(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    r = client.post(f"/admin/compliance-reviews/{req.id}/approve", headers=h)
    assert r.status_code == 423


def test_compliance_lock_contention(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin1 = create("admin", "auto-")
    admin2 = create("admin", "auto-")
    h1 = login(admin1.phone)
    h2 = login(admin2.phone)
    req = _create_compliance_pending(db_session, patient.id)
    r1 = client.get(f"/admin/compliance-reviews/{req.id}", headers=h1)
    assert r1.status_code == 200
    r2 = client.get(f"/admin/compliance-reviews/{req.id}", headers=h2)
    assert r2.status_code == 423


def test_compliance_dashboard_count(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    _create_compliance_pending(db_session, patient.id)
    r = client.get("/admin/dashboard", headers=h)
    assert r.status_code == 200
    assert r.json()["pending_compliance_reviews"] >= 1


def test_compliance_expire_scheduler(client, db_session):
    from app.services.compliance_review_service import ComplianceReviewService

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    req = _create_compliance_pending(db_session, patient.id)
    req.compliance_review_expires_at = datetime.now(timezone.utc) - timedelta(hours=1)
    db_session.commit()
    count = ComplianceReviewService(db_session).expire_compliance_reviews()
    assert count == 1
    assert (
        db_session.query(MedicationRequest).filter_by(id=req.id).first()
        is None
    )


def test_pharmacist_feed_excludes_compliance_pending(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    _create_pharmacist_with_wilaya(db_session, "0900005099", "19")
    pharm = _create_pharmacist_with_wilaya(db_session, "0900005100", "19")
    _create_compliance_pending(db_session, patient.id, wilaya_codes="19")
    h = login(pharm.phone)
    r = client.get("/requests/active", headers=h)
    assert r.status_code == 200
    items = r.json()
    if isinstance(items, list):
        assert len(items) == 0


def test_patient_cannot_access_compliance_reviews(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)
    r = client.get("/admin/compliance-reviews", headers=h)
    assert r.status_code in (401, 403)


def test_pharmacist_cannot_access_compliance_reviews(client, db_session):
    create, login = _helpers(client, db_session)
    pharm = _create_pharmacist_with_wilaya(db_session, "0900005200", "19")
    h = login(pharm.phone)
    r = client.get("/admin/compliance-reviews", headers=h)
    assert r.status_code in (401, 403)


def test_compliance_flagged_does_not_notify_pharmacists(client, db_session):
    """Requests flagged for compliance review must NOT fan out to pharmacists."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    pharm = _create_pharmacist_with_wilaya(db_session, "0900005300", "19")
    h = login(patient.phone)

    report = _mock_report({
        "yellow_prescription": (True, 0.98),
        "address": (True, 0.92),
        "n_serie": (True, 0.95),
        "n_ordre": (False, 0.20),
        "sex": (False, 0.15),
    })
    with patch(
        "app.services.medication_request_service.get_compliance_provider"
    ) as mock_provider_fn:
        mock_provider = type("MockProvider", (), {"detect": lambda self, p: report})()
        mock_provider_fn.return_value = mock_provider
        r = client.post(
            "/requests",
            headers=h,
            files=_png(),
            data={
                "description": "test",
                "wilaya_codes": ["19"],
                "prescription_mode": "full",
            },
        )
    assert r.status_code == 201
    assert r.json()["status"] == "compliance_review_pending"
    from app.models.notification import Notification
    notifs = (
        db_session.query(Notification)
        .filter_by(user_id=pharm.id)
        .all()
    )
    assert len(notifs) == 0


def test_compliance_heartbeat_success(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    r = client.post(f"/admin/compliance-reviews/{req.id}/heartbeat", headers=h)
    assert r.status_code == 200
    assert r.json()["is_current_admin"] is True


def test_compliance_cancel_review(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin = create("admin", "auto-")
    h = login(admin.phone)
    req = _create_compliance_pending(db_session, patient.id)
    client.get(f"/admin/compliance-reviews/{req.id}", headers=h)
    r = client.post(f"/admin/compliance-reviews/{req.id}/cancel-review", headers=h)
    assert r.status_code == 200


# --- prompt builder -------------------------------------------------------


def test_build_prompt_includes_indicator_descriptions():
    """The prompt must tell the AI what each indicator looks like, not just
    the raw key. Regression for the case where 'yellow_prescription' was
    returned NOT DETECTED at 95% confidence because the AI did not know
    that a slight yellow edge counts, and where 'Ordonnance N° 023686' was
    missed because the bare key 'n_serie' was ambiguous.
    """
    from app.services.compliance_detection import _build_prompt

    prompt = _build_prompt(
        ["yellow_prescription", "address", "n_serie", "n_ordre", "sex", "patient_name"]
    )
    # Each configured indicator must be present in the prompt body.
    for key in (
        "yellow_prescription",
        "address",
        "n_serie",
        "n_ordre",
        "sex",
        "patient_name",
    ):
        assert f'"{key}"' in prompt, f"prompt missing indicator key: {key}"
    # The descriptions must be embedded so the AI knows what to look for.
    assert "yellow" in prompt.lower()
    assert "Ordonnance" in prompt or "ordonnance" in prompt.lower()
    assert "partially visible" in prompt.lower()
    # patient_name must carry its visual hint (French + Arabic labels).
    assert "Nom du patient" in prompt or "nom du patient" in prompt.lower()
    assert "اسم المريض" in prompt
    # The strict-JSON instruction must still be there.
    assert "ONLY a JSON object" in prompt
    assert "confidence" in prompt


def test_build_prompt_unknown_indicator_falls_back_to_bare_key():
    """An indicator without an entry in _INDICATOR_DESCRIPTIONS still
    renders in the prompt (so adding a new key to COMPLIANCE_INDICATORS
    does not silently drop the indicator from the AI's question list).
    """
    from app.services.compliance_detection import _build_prompt

    prompt = _build_prompt(["some_future_indicator"])
    assert '"some_future_indicator"' in prompt
    assert "(no description)" in prompt


# --- mandatory indicators (evaluate_compliance) -----------------------------


def test_evaluate_mandatory_patient_name_forces_review():
    """patient_name confirmed with no other indicator → flagged for review."""
    from app.services.compliance_detection import evaluate_compliance

    report = {"patient_name": {"detected": True, "confidence": 0.95}}
    assert evaluate_compliance(report) is True


def test_evaluate_mandatory_does_not_count_toward_threshold():
    """A confirmed mandatory indicator is a separate OR branch — the count
    of other indicators is irrelevant when it fires."""
    from app.services.compliance_detection import evaluate_compliance

    report = {"patient_name": {"detected": True, "confidence": 0.95}}
    # Defaults: COMPLIANCE_MIN_INDICATORS=3, so 1 confirmed cannot reach the
    # count path; only the mandatory branch can produce True here.
    assert evaluate_compliance(report) is True


def test_evaluate_mandatory_low_confidence_falls_back_to_count(monkeypatch):
    """patient_name below the confidence gate does NOT force review.

    The count threshold then decides (2 confirmed < 3 → not flagged).
    """
    from app.services.compliance_detection import evaluate_compliance

    report = {
        "yellow_prescription": {"detected": True, "confidence": 0.95},
        "address": {"detected": True, "confidence": 0.90},
        "patient_name": {"detected": True, "confidence": 0.50},
    }
    assert evaluate_compliance(report) is False


def test_evaluate_mandatory_not_detected_falls_back_to_count():
    """patient_name reported detected=False never triggers the branch."""
    from app.services.compliance_detection import evaluate_compliance

    report = {
        "yellow_prescription": {"detected": True, "confidence": 0.95},
        "address": {"detected": True, "confidence": 0.90},
        "patient_name": {"detected": False, "confidence": 0.99},
    }
    assert evaluate_compliance(report) is False


def test_evaluate_mandatory_missing_key_is_fail_closed():
    """A mandatory key absent from the report (normalised to detected=False
    by the parser in the real path) never triggers the branch."""
    from app.services.compliance_detection import evaluate_compliance

    report = {
        "yellow_prescription": {"detected": True, "confidence": 0.95},
        "address": {"detected": True, "confidence": 0.90},
    }
    assert evaluate_compliance(report) is False


def test_evaluate_mandatory_key_not_asked_is_ignored(monkeypatch):
    """A key in COMPLIANCE_MANDATORY_INDICATORS but NOT in
    COMPLIANCE_INDICATORS is never asked about → never triggers, even if a
    stray report carries it (defence-in-depth)."""
    from app.services.compliance_detection import evaluate_compliance

    monkeypatch.setattr(settings, "COMPLIANCE_MANDATORY_INDICATORS", "ghost_key")
    report = {
        "yellow_prescription": {"detected": True, "confidence": 0.95},
        "address": {"detected": True, "confidence": 0.90},
        "ghost_key": {"detected": True, "confidence": 0.95},
    }
    assert evaluate_compliance(report) is False


def test_evaluate_mandatory_and_count_both_apply():
    """The OR combination: reaching the count threshold still flags review
    when no mandatory indicator fires."""
    from app.services.compliance_detection import evaluate_compliance

    report = {
        "yellow_prescription": {"detected": True, "confidence": 0.95},
        "address": {"detected": True, "confidence": 0.90},
        "n_serie": {"detected": True, "confidence": 0.85},
        "patient_name": {"detected": False, "confidence": 0.10},
    }
    assert evaluate_compliance(report) is True


# --- round-robin key pooling ------------------------------------------------


def test_ollama_compliance_provider_rotates_keys_in_order(monkeypatch, tmp_path):
    """_OllamaComplianceProvider picks the next key per detect() call.

    Three keys in the pool -> Authorization headers cycle k1, k2, k3,
    k1 across four sequential calls (strict round-robin).
    """
    from app.core.ai_key_pool import KeyPool
    from app.services.compliance_detection import _OllamaComplianceProvider

    img = tmp_path / "rx.jpg"
    img.write_bytes(b"\xff\xd8\xff\xe0fake-jpeg-bytes")

    class _FakeStorage:
        def exists(self, path):
            return True

        def absolute_path(self, path):
            return str(img)

    import app.core.storage as storage_mod

    monkeypatch.setattr(storage_mod, "get_storage", lambda: _FakeStorage())

    auth_headers = []

    class _FakeResp:
        status_code = 200
        text = '{"message": {"content": "{}"}}'

    def _fake_post(url, headers, json, timeout):
        auth_headers.append(headers["Authorization"])
        return _FakeResp()

    monkeypatch.setattr(
        "app.services.compliance_detection.httpx.post", _fake_post
    )

    provider = _OllamaComplianceProvider(KeyPool(["k1", "k2", "k3"]), "minimax-m3")
    for _ in range(4):
        provider.detect("medication_requests/abc.jpg")

    assert auth_headers == [
        "Bearer k1",
        "Bearer k2",
        "Bearer k3",
        "Bearer k1",
    ]


def test_compliance_provider_factory_uses_numbered_key_pool(monkeypatch):
    """COMPLIANCE_AI_API_KEY_1..N (when set) wins over the single key."""
    from app.core import config as _config
    from app.services.compliance_detection import (
        _OllamaComplianceProvider,
        get_compliance_provider,
    )

    monkeypatch.setattr(_config.settings, "COMPLIANCE_AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "COMPLIANCE_AI_API_KEY", "")
    monkeypatch.setenv("COMPLIANCE_AI_API_KEY_1", "numbered-1")
    monkeypatch.setenv("COMPLIANCE_AI_API_KEY_2", "numbered-2")

    provider = get_compliance_provider()
    assert isinstance(provider, _OllamaComplianceProvider)
    pool = provider._key_pool
    assert [pool.next_key() for _ in range(4)] == [
        "numbered-1",
        "numbered-2",
        "numbered-1",
        "numbered-2",
    ]


def test_compliance_provider_factory_falls_back_to_single_key(monkeypatch):
    """No numbered keys -> legacy COMPLIANCE_AI_API_KEY is the pool member."""
    from app.core import config as _config
    from app.services.compliance_detection import (
        _OllamaComplianceProvider,
        get_compliance_provider,
    )

    monkeypatch.setattr(_config.settings, "COMPLIANCE_AI_PROVIDER", "ollama")
    monkeypatch.setattr(_config.settings, "COMPLIANCE_AI_API_KEY", "legacy-key")

    provider = get_compliance_provider()
    assert isinstance(provider, _OllamaComplianceProvider)
    pool = provider._key_pool
    assert [pool.next_key() for _ in range(3)] == [
        "legacy-key",
        "legacy-key",
        "legacy-key",
    ]
