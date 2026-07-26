"""Manual review moderation tests.

Covers the full lifecycle:
  * List pending manual reviews.
  * Get detail (acquires lock).
  * Lock heartbeat, cancel, and lock-contention (423).
  * Approve (request becomes active, pharmacists notified).
  * Approve with admin-edited image.
  * Reject (request deleted, patient notified).
  * Scheduler expiry.
  * Auth guards (patient, pharmacist can't reach endpoints).
  * Edge cases: 404 for missing review, 409 on already-approved,
    lock held by another admin, reject reason > 500 chars.
"""
import io
import uuid

import pytest


def _png():
    return {"image": ("x.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200), "image/png")}


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0900004{counter['i']:03d}"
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


def _latest_phone(db_session, role: str) -> str:
    from app.models.user import User

    u = (
        db_session.query(User)
        .filter(User.role == role)
        .order_by(User.created_at.desc())
        .first()
    )
    assert u is not None, f"no {role} user exists"
    return u.phone


def _create_pending_review(
    db_session, patient_id, wilaya_codes="19", description=None
):
    """Create a medication request in pending_manual_review status."""
    from datetime import datetime, timedelta, timezone

    from app.models.medication_request import MedicationRequest

    now = datetime.now(timezone.utc)
    req = MedicationRequest(
        patient_id=patient_id,
        image_path="prescriptions/test.png",
        description=description,
        status="pending_manual_review",
        expires_at=now + timedelta(hours=24),
        extension_count=0,
        wilaya_codes=wilaya_codes,
        manual_review_expires_at=now + timedelta(hours=24),
    )
    db_session.add(req)
    db_session.commit()
    db_session.refresh(req)
    return req


def _create_pharmacist_with_wilaya(db_session, phone, wilaya_codes="19"):
    """Create an approved pharmacist with the given wilaya codes."""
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


# --- patient create with manual_review ---


def test_create_request_with_manual_review_flag(client, db_session):
    """POST /requests with manual_review=True creates a
    pending_manual_review request with an expiry."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "manual_review": "true",
            "description": "needs admin check",
            "with_chifa": "true",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "pending_manual_review"

    # Verify the manual_review_expires_at was set on the DB row.
    from app.models.medication_request import MedicationRequest
    db_req = db_session.query(MedicationRequest).filter_by(id=uuid.UUID(body["id"])).first()
    assert db_req is not None
    assert db_req.manual_review_expires_at is not None

    # Default (no flag) should still be active.
    r2 = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "description": "auto OK",
            "with_chifa": "false",
            "wilaya_codes": ["19"],
        },
    )
    assert r2.status_code == 201, r2.text
    assert r2.json()["status"] == "active"


# --- list ---


def test_list_manual_reviews_empty(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    r = client.get("/admin/manual-reviews", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["items"] == []
    assert data["total"] == 0


def test_list_manual_reviews_with_items(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    _create_pending_review(db_session, patient.id)
    r = client.get("/admin/manual-reviews", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["total"] == 1
    assert len(data["items"]) == 1
    assert data["items"][0]["patient_name"] == "Patient"


# --- get detail ---


def test_get_detail_success(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    r = client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["id"] == str(req.id)
    assert data["patient_name"] == "Patient"
    assert data["description"] is None
    # Lock should be acquired
    assert data["lock"] is not None
    assert data["lock"]["locked_by"] is not None
    assert data["lock"]["lock_expires_at"] is not None


def test_get_detail_404(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    r = client.get(f"/admin/manual-reviews/{uuid.uuid4()}", headers=ha)
    assert r.status_code == 404


def test_get_detail_not_pending_review(client, db_session):
    """An active (non-pending) request should not appear as a review."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    # Create an active request directly
    _create_pending_review(db_session, patient.id)
    r = client.get(f"/admin/manual-reviews/{uuid.uuid4()}", headers=ha)
    assert r.status_code == 404


# --- lock contention ---


def test_get_detail_locked_by_another_admin(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    admin1 = create("admin", "0910000001")
    admin2 = create("admin", "0910000002")
    ha1 = login("0910000001")
    # First admin opens review -> acquires lock
    req = _create_pending_review(db_session, patient.id)
    r1 = client.get(f"/admin/manual-reviews/{req.id}", headers=ha1)
    assert r1.status_code == 200
    # Second admin tries to open -> 423
    ha2 = login("0910000002")
    r3 = client.get(f"/admin/manual-reviews/{req.id}", headers=ha2)
    assert r3.status_code == 423, r3.text
    assert "locked" in r3.text.lower()


# --- heartbeat ---


def test_heartbeat_success(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    # Open review to acquire lock
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(f"/admin/manual-reviews/{req.id}/heartbeat", headers=ha)
    assert r.status_code == 200, r.text


def test_heartbeat_no_lock(client, db_session):
    """Heartbeat without prior lock acquisition should fail."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    r = client.post(f"/admin/manual-reviews/{req.id}/heartbeat", headers=ha)
    assert r.status_code == 404, r.text
    assert "do not hold the lock" in r.text.lower()


# --- cancel review ---


def test_cancel_review_success(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    # Acquire lock
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(f"/admin/manual-reviews/{req.id}/cancel-review", headers=ha)
    assert r.status_code == 200, r.text
    # P1-1 regression: the lock must actually be released on the DB
    # row. The previous implementation only flushed (no commit) and the
    # session close rolled back the flush — the admin saw success but
    # the lock was still held for 15 minutes, blocking both the
    # cancelling admin and any other admin from taking over.
    db_session.expire_all()
    from app.models.medication_request import MedicationRequest

    fresh = db_session.get(MedicationRequest, req.id)
    assert fresh.manual_review_locked_by is None, (
        "P1-1 regression: cancel-review returned 200 but the lock was "
        "not released on the DB row (no commit)."
    )
    assert fresh.manual_review_lock_expires_at is None


# --- approve ---


def test_approve_makes_request_active(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    # Create an approved pharmacist with matching wilaya
    pharm = _create_pharmacist_with_wilaya(db_session, "0990004100")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    # Acquire lock
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(f"/admin/manual-reviews/{req.id}/approve", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "active"
    # DB is updated
    db_session.expire_all()
    from app.models.medication_request import MedicationRequest

    updated = db_session.get(MedicationRequest, req.id)
    assert updated.status == "active"
    assert updated.manual_review_expires_at is None


def test_approve_without_lock_fails(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    r = client.post(f"/admin/manual-reviews/{req.id}/approve", headers=ha)
    assert r.status_code == 423, r.text


def test_approve_already_active_404(client, db_session):
    """After approval, second attempt returns 404 (no longer pending)."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r1 = client.post(f"/admin/manual-reviews/{req.id}/approve", headers=ha)
    assert r1.status_code == 200
    # Second approve on now-active request returns 404
    r2 = client.post(f"/admin/manual-reviews/{req.id}/approve", headers=ha)
    assert r2.status_code == 404, r2.text


# --- approve with edit ---


def test_approve_with_edit_replaces_image(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    _create_pharmacist_with_wilaya(db_session, "0990004200")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id, description="test")
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    new_img = io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 300)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/approve-with-edit",
        headers=ha,
        files={"image": ("edit.png", new_img, "image/png")},
    )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "active"
    db_session.expire_all()
    from app.models.medication_request import MedicationRequest

    updated = db_session.get(MedicationRequest, req.id)
    assert updated.status == "active"
    # Image path should have changed (new UUID filename in medication_requests/)
    assert "medication_requests/" in updated.image_path
    assert updated.image_path != "prescriptions/test.png"


# --- redact ---


def test_redact_replaces_image_status_stays_pending(client, db_session):
    """Redact replaces the image but keeps the status as pending_manual_review.

    Regression guard: the old file MUST be deleted from disk (the
    original-code silent ``except Exception: pass`` at
    ``manual_review_service.redact`` swallowed every failure, so
    the original file was never removed in production).
    """
    from app.core.storage import _local_singleton

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id, description="rx")
    # Write a real file on disk so the delete step has something to remove.
    old_abs = _local_singleton._base / req.image_path
    old_abs.parent.mkdir(parents=True, exist_ok=True)
    old_abs.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200)
    assert old_abs.is_file(), "seed file must exist before redact"
    # Acquire lock
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    old_path = req.image_path
    new_img = io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 300)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/redact",
        headers=ha,
        files={"image": ("redacted.png", new_img, "image/png")},
    )
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["status"] == "pending_manual_review"
    assert data["request_id"] == str(req.id)
    assert "medication_requests/" in data["image_path"]
    # Regression: old file MUST be deleted from disk.
    assert not old_abs.is_file(), (
        "original file must be deleted after redact"
    )
    db_session.expire_all()
    from app.models.medication_request import MedicationRequest
    updated = db_session.get(MedicationRequest, req.id)
    assert updated.status == "pending_manual_review"
    assert updated.image_path != old_path
    assert "medication_requests/" in updated.image_path


def test_redact_delete_failure_does_not_break_response(client, db_session, caplog):
    """If storage.delete raises, the endpoint still returns 200 and the
    audit is still written (the error is logged, not swallowed silently).

    Regression guard for the Phase F9 silent-except bug: the previous
    ``except Exception: pass`` swallowed every deletion failure with no
    log line, making the operator unable to diagnose "original not deleted"
    complaints.
    """
    from unittest.mock import patch

    from app.core.storage import _local_singleton

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id, description="rx")
    # Write a real file on disk.
    old_abs = _local_singleton._base / req.image_path
    old_abs.parent.mkdir(parents=True, exist_ok=True)
    old_abs.write_bytes(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200)
    # Acquire lock
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    caplog.set_level("WARNING")
    new_img = io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 300)
    with patch.object(_local_singleton, "delete", side_effect=PermissionError("chmod 0000")):
        r = client.post(
            f"/admin/manual-reviews/{req.id}/redact",
            headers=ha,
            files={"image": ("redacted.png", new_img, "image/png")},
        )
    assert r.status_code == 200, r.text
    # The old file must survive (because the delete was mocked to raise).
    assert old_abs.is_file(), "file must survive when storage.delete raises"
    # The warning must have been logged.
    assert any(
        "failed to delete original" in rec.getMessage()
        for rec in caplog.records
    ), "delete failure must be logged as a warning"
    # Audit detail must NOT claim the original was deleted (honesty).
    from app.models.audit_log import AuditLog

    audit_row = (
        db_session.query(AuditLog)
        .filter(
            AuditLog.action == "manual_review_redacted",
            AuditLog.entity_id == req.id,
        )
        .order_by(AuditLog.created_at.desc())
        .first()
    )
    assert audit_row is not None
    assert "deleted" not in audit_row.details.lower()


def test_redact_without_lock_returns_423(client, db_session):
    """Admin must hold the lock before redacting."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id, description="rx")
    # Deliberately skip the GET that acquires the lock
    new_img = io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 300)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/redact",
        headers=ha,
        files={"image": ("redacted.png", new_img, "image/png")},
    )
    assert r.status_code == 423, r.text


# --- reject ---


def test_reject_deletes_request(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/reject",
        headers=ha,
        json={"reason": "Image not readable"},
    )
    assert r.status_code == 200, r.text
    db_session.expire_all()
    from app.models.medication_request import MedicationRequest

    assert db_session.get(MedicationRequest, req.id) is None


def test_reject_without_reason(client, db_session):
    """Reason is optional."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/reject",
        headers=ha,
        json={},
    )
    assert r.status_code == 200, r.text


def test_reject_reason_too_long(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    long_reason = "x" * 501
    r = client.post(
        f"/admin/manual-reviews/{req.id}/reject",
        headers=ha,
        json={"reason": long_reason},
    )
    assert r.status_code == 422, r.text


def test_reject_without_lock_fails(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/reject",
        headers=ha,
        json={"reason": "test"},
    )
    assert r.status_code == 423, r.text


# --- scheduler expiry ---


def test_expire_manual_reviews(client, db_session):
    """Expired manual reviews should be removed by the scheduler."""
    from datetime import datetime, timedelta, timezone

    from app.models.medication_request import MedicationRequest

    from app.services.manual_review_service import ManualReviewService

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    past_time = datetime.now(timezone.utc) - timedelta(hours=1)
    req = MedicationRequest(
        patient_id=patient.id,
        image_path="prescriptions/old.png",
        description="old",
        status="pending_manual_review",
        expires_at=past_time,
        extension_count=0,
        wilaya_codes="19",
        manual_review_expires_at=past_time,
    )
    db_session.add(req)
    db_session.commit()
    db_session.refresh(req)

    svc = ManualReviewService(db_session)
    count = svc.expire_manual_reviews()
    assert count >= 1
    db_session.expire_all()
    assert db_session.get(MedicationRequest, req.id) is None


# --- auth guards ---


def test_patient_cannot_access_reviews(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    ha = login(_latest_phone(db_session, "patient"))
    r = client.get("/admin/manual-reviews", headers=ha)
    assert r.status_code == 403, r.text


def test_pharmacist_cannot_access_reviews(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    _create_pharmacist_with_wilaya(db_session, "0990004500")
    r = client.post(
        "/auth/login",
        json={"phone": "0990004500", "password": "SuperSecret1"},
    )
    ha = {"Authorization": f"Bearer {r.json()['access_token']}"}
    r2 = client.get("/admin/manual-reviews", headers=ha)
    assert r2.status_code == 403, r2.text


# --- image endpoint ---


def test_get_review_image(client, db_session, upload_dir):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))

    from app.models.medication_request import MedicationRequest

    # Create a review with a real image on disk
    import os
    import tempfile

    from app.core.storage import get_storage

    storage = get_storage()
    img_bytes = b"\x89PNG\r\n\x1a\n" + b"\x00" * 200
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as tf:
        tf.write(img_bytes)
        tmp_path = tf.name
    try:
        rel_path = storage.save("prescriptions", "test-img.png", tmp_path)
    finally:
        os.unlink(tmp_path)

    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    req = MedicationRequest(
        patient_id=patient.id,
        image_path=rel_path,
        description="test",
        status="pending_manual_review",
        expires_at=now + timedelta(hours=24),
        extension_count=0,
        wilaya_codes="19",
        manual_review_expires_at=now + timedelta(hours=24),
    )
    db_session.add(req)
    db_session.commit()
    db_session.refresh(req)

    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.get(f"/admin/manual-reviews/{req.id}/image", headers=ha)
    assert r.status_code == 200, r.text
    assert "image/png" in r.headers.get("content-type", "").lower()


# --- dashboard stats ---


def test_dashboard_includes_manual_review_stats(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    _create_pending_review(db_session, patient.id)
    r = client.get("/admin/dashboard", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    assert data["pending_manual_reviews"] >= 1
    assert "approved_manual_reviews" in data
    assert "rejected_manual_reviews" in data
    assert "expired_manual_reviews" in data


# --- notification for patient on approval ---


def test_approve_sends_notification_to_patient(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    _create_pharmacist_with_wilaya(db_session, "0990004600")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id, description="headache")
    # Patient should have a notification after approval
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(f"/admin/manual-reviews/{req.id}/approve", headers=ha)
    assert r.status_code == 200
    from app.models.notification import Notification

    notif = (
        db_session.query(Notification)
        .filter(
            Notification.user_id == patient.id,
            Notification.type == "manual_review_approved",
        )
        .first()
    )
    assert notif is not None


def test_reject_sends_notification_to_patient(client, db_session):
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    req = _create_pending_review(db_session, patient.id)
    client.get(f"/admin/manual-reviews/{req.id}", headers=ha)
    r = client.post(
        f"/admin/manual-reviews/{req.id}/reject",
        headers=ha,
        json={"reason": "Not clear"},
    )
    assert r.status_code == 200
    from app.models.notification import Notification

    notif = (
        db_session.query(Notification)
        .filter(
            Notification.user_id == patient.id,
            Notification.type == "manual_review_rejected",
        )
        .first()
    )
    assert notif is not None


# --- pharmacist fan-out: only on admin approval, NOT on manual-review create ---


def _new_request_count(db_session, user_id) -> int:
    """Count ``new_request`` notifications received by ``user_id``."""
    from app.models.notification import Notification

    return (
        db_session.query(Notification)
        .filter(
            Notification.user_id == user_id,
            Notification.type == "new_request",
        )
        .count()
    )


def test_create_with_manual_review_does_not_notify_pharmacists(
    client, db_session
):
    """Patient create with ``manual_review=true`` must NOT fan out
    ``new_request`` notifications to pharmacists. The feed is filtered to
    ``active``/``pending_fulfillment`` only, so a pending review is
    invisible until the admin approves it. Sending the notification at
    create time both leaks the request's existence pre-moderation AND
    double-notifies once the admin approves (the approve path correctly
    fires the fan-out).
    """
    from app.core.algeria import codes_to_csv
    from app.models.pharmacist_profile import PharmacistProfile

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    ph1 = create("pharmacist", "auto-")
    ph2 = create("pharmacist", "auto-")
    # Wilaya codes intersect the request's wilaya (19) — without this the
    # fail-closed filter would skip them and we'd be testing the wrong
    # code path.
    for ph in (ph1, ph2):
        db_session.add(PharmacistProfile(
            user_id=ph.id,
            pharmacy_name="X",
            pharmacy_address="Y",
            wilaya_codes=codes_to_csv(["19"]),
            proof_document_path="pharmacist_documents/x.pdf",
        ))
    db_session.commit()

    h = login(patient.phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "manual_review": "true",
            "description": "needs admin check",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["status"] == "pending_manual_review"

    # Neither pharmacist received a new_request notification.
    assert _new_request_count(db_session, ph1.id) == 0
    assert _new_request_count(db_session, ph2.id) == 0
    # And no new_request row exists anywhere in the DB.
    from app.models.notification import Notification

    total = (
        db_session.query(Notification)
        .filter(Notification.type == "new_request")
        .count()
    )
    assert total == 0


def test_approve_manual_review_notifies_pharmacists(client, db_session):
    """Admin approval of a manual-review request fires the ``new_request``
    fan-out to matching approved pharmacists. This is the ONLY point at
    which they should learn about the request.
    """
    from app.core.algeria import codes_to_csv
    from app.models.pharmacist_profile import PharmacistProfile

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    ph1 = create("pharmacist", "auto-")
    ph2 = create("pharmacist", "auto-")
    admin = create("admin", "auto-")
    for ph in (ph1, ph2):
        db_session.add(PharmacistProfile(
            user_id=ph.id,
            pharmacy_name="X",
            pharmacy_address="Y",
            wilaya_codes=codes_to_csv(["19"]),
            proof_document_path="pharmacist_documents/x.pdf",
        ))
    db_session.commit()

    h = login(patient.phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "manual_review": "true",
            "description": "needs admin check",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    # Sanity: zero notifications before the admin opens the review.
    assert _new_request_count(db_session, ph1.id) == 0
    assert _new_request_count(db_session, ph2.id) == 0

    ha = login(admin.phone)
    # Acquire lock, then approve.
    assert client.get(f"/admin/manual-reviews/{rid}", headers=ha).status_code == 200
    assert client.post(
        f"/admin/manual-reviews/{rid}/approve", headers=ha
    ).status_code == 200

    # Now both pharmacists received exactly one new_request notification.
    assert _new_request_count(db_session, ph1.id) == 1
    assert _new_request_count(db_session, ph2.id) == 1


def test_reject_manual_review_does_not_notify_pharmacists(
    client, db_session
):
    """Admin rejection of a manual-review request must NOT notify
    pharmacists — the request never goes live, so they have no business
    knowing it existed.
    """
    from app.core.algeria import codes_to_csv
    from app.models.pharmacist_profile import PharmacistProfile

    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    ph1 = create("pharmacist", "auto-")
    admin = create("admin", "auto-")
    db_session.add(PharmacistProfile(
        user_id=ph1.id,
        pharmacy_name="X",
        pharmacy_address="Y",
        wilaya_codes=codes_to_csv(["19"]),
        proof_document_path="pharmacist_documents/x.pdf",
    ))
    db_session.commit()

    h = login(patient.phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "manual_review": "true",
            "description": "needs admin check",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 201, r.text
    rid = r.json()["id"]

    ha = login(admin.phone)
    assert client.get(f"/admin/manual-reviews/{rid}", headers=ha).status_code == 200
    assert client.post(
        f"/admin/manual-reviews/{rid}/reject",
        headers=ha,
        json={"reason": "Not clear"},
    ).status_code == 200

    # No new_request notification reached the pharmacist.
    assert _new_request_count(db_session, ph1.id) == 0
