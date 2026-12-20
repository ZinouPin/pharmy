"""F9.3 — Admin user deletion tests.

Covers the hard-delete with CASCADE flow:
  * DELETE /admin/users/{id} — the actual deletion
  * GET  /admin/users/{id}/delete-impact — preflight count

CASCADE rules (see backend/app/models/):
  * medication_requests.patient_id       → CASCADE  (deleting patient wipes their requests)
  * pharmacist_profiles.user_id          → CASCADE  (deleting pharmacist wipes their profile)
  * pharmacy_responses.pharmacist_id     → CASCADE  (deleting pharmacist wipes their responses)
  * notifications.user_id                → CASCADE  (deleting user wipes their notifications)
  * audit_logs.actor_user_id             → SET NULL (actor is anonymised, row stays)
  * login_attempts.user_id               → SET NULL
  * system_settings.updated_by           → SET NULL
  * medication_requests.accepted_response_id / fulfilled_by_response_id
      → SET NULL on the underlying pharmacy_responses.id (the response is
        CASCADE'd; the request's pointers become NULL via SET NULL).
"""
import io
import uuid
from pathlib import Path

import pytest

from app.core.storage import _local_singleton
from app.models.medication_request import MedicationRequest
from app.models.notification import Notification
from app.models.user import User


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _png_bytes() -> bytes:
    return b"\x89PNG\r\n\x1a\n" + b"\x00" * 200


def _png_upload() -> dict:
    return {
        "image": (
            "x.png",
            io.BytesIO(_png_bytes()),
            "image/png",
        )
    }


def _storage_root() -> Path:
    """The on-disk path the LocalStorage singleton was bound to at import time.

    The conftest's per-test ``upload_dir`` fixture monkey-patches
    ``settings.UPLOAD_DIR`` but the singleton was constructed at app import
    time, so the actual disk location for the lifetime of the test process
    is the import-time path. Tests that need to read/write files on disk
    must go through this helper.
    """
    return _local_singleton._base


@pytest.fixture()
def clean_storage():
    """Wipe the storage root's medication_requests + pharmacist_documents
    subdirs before AND after the test so cross-test pollution is impossible.
    """
    for sub in ("medication_requests", "pharmacist_documents"):
        root = _storage_root() / sub
        if root.exists():
            for f in root.iterdir():
                try:
                    f.unlink()
                except FileNotFoundError:
                    pass
    yield
    for sub in ("medication_requests", "pharmacist_documents"):
        root = _storage_root() / sub
        if root.exists():
            for f in root.iterdir():
                try:
                    f.unlink()
                except FileNotFoundError:
                    pass


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0990004{counter['i']:03d}"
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


def _admin_headers(client, db_session) -> dict:
    """Create + login an admin and return the bearer headers."""
    from app.core.security import hash_password
    from app.models.user import User as _U

    # Use a deterministic phone so a second admin in the same test can
    # be created without collision.
    u = _U(
        name="Admin",
        phone="0990004000",
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    r = client.post(
        "/auth/login",
        json={"phone": "0990004000", "password": "SuperSecret1"},
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _create_patient_with_requests(client, db_session, phone: str, n: int) -> tuple[str, list[str]]:
    """Create a patient, login, POST n requests, return (patient_id, image_paths)."""
    from app.core.security import hash_password
    from app.models.user import User as _U

    pat = _U(
        name="Pat",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(pat)
    db_session.commit()
    db_session.refresh(pat)

    h = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1"},
    )
    assert h.status_code == 200, h.text
    headers = {"Authorization": f"Bearer {h.json()['access_token']}"}

    paths: list[str] = []
    for _ in range(n):
        r = client.post(
            "/requests",
            headers=headers,
            files=_png_upload(),
            data={"description": "test", "wilaya_codes": ["19"]},
        )
        assert r.status_code == 201, r.text
        paths.append(r.json()["id"])
    return str(pat.id), paths


def _create_pharmacist_with_responses(
    db_session, phone: str
) -> tuple[str, str, list[str]]:
    """Create a pharmacist + profile + n responses on patient-owned requests.
    Returns (pharmacist_id, profile_proof_path, request_ids_they_responded_to).
    """
    from app.core.security import hash_password
    from app.models.medication_request import MedicationRequest
    from app.models.pharmacist_profile import PharmacistProfile
    from app.models.user import User as _U
    from app.models.pharmacy_response import PharmacyResponse
    from datetime import datetime, timedelta, timezone

    pharm = _U(
        name="Pharm",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(pharm)
    db_session.flush()
    proof_path = "pharmacist_documents/test_proof.pdf"
    profile = PharmacistProfile(
        user_id=pharm.id,
        pharmacy_name="Test Pharmacy",
        pharmacy_address="123 Test St",
        proof_document_path=proof_path,
        wilaya_codes=",19,",
    )
    db_session.add(profile)

    # Create 3 patients with 1 request each.
    request_ids: list[str] = []
    for i in range(3):
        p = _U(
            name=f"Pat{i}",
            phone=f"0990005{i:03d}",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
        db_session.add(p)
        db_session.flush()
        now = datetime.now(timezone.utc)
        req = MedicationRequest(
            patient_id=p.id,
            image_path="medication_requests/seed.png",
            description="x",
            status="active",
            expires_at=now + timedelta(hours=24),
            extension_count=0,
            wilaya_codes=",19,",
        )
        db_session.add(req)
        db_session.flush()
        resp = PharmacyResponse(
            request_id=req.id,
            pharmacist_id=pharm.id,
            response_status="YES",
        )
        db_session.add(resp)
        request_ids.append(str(req.id))

    db_session.commit()
    db_session.refresh(pharm)
    return str(pharm.id), proof_path, request_ids


# ---------------------------------------------------------------------------
# preflight endpoint
# ---------------------------------------------------------------------------

def test_delete_impact_patient_counts_requests_and_files(
    client, db_session, clean_storage
):
    ha = _admin_headers(client, db_session)
    patient_id, _ = _create_patient_with_requests(
        client, db_session, "0990004010", n=3
    )
    r = client.get(f"/admin/users/{patient_id}/delete-impact", headers=ha)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["medication_requests"] == 3
    assert body["pharmacy_responses"] == 0
    assert body["files_to_delete"] == 3


def test_delete_impact_pharmacist_counts_responses_and_proof(
    client, db_session, clean_storage
):
    ha = _admin_headers(client, db_session)
    pharm_id, proof_path, _ = _create_pharmacist_with_responses(
        db_session, "0990005011"
    )
    # The proof document doesn't have to exist on disk for the impact
    # counter to see it — the path is enough.
    r = client.get(f"/admin/users/{pharm_id}/delete-impact", headers=ha)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["pharmacy_responses"] == 3
    assert body["medication_requests"] == 0
    assert body["files_to_delete"] == 1


def test_delete_impact_admin_rejected_with_400(client, db_session):
    ha = _admin_headers(client, db_session)
    from app.core.security import hash_password
    from app.models.user import User as _U

    admin = _U(
        name="Admin2",
        phone="0990004012",
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(admin)
    db_session.commit()
    r = client.get(f"/admin/users/{admin.id}/delete-impact", headers=ha)
    assert r.status_code == 400, r.text


def test_delete_impact_missing_user_returns_404(client, db_session):
    ha = _admin_headers(client, db_session)
    r = client.get(
        f"/admin/users/{uuid.uuid4()}/delete-impact", headers=ha
    )
    assert r.status_code == 404, r.text


# ---------------------------------------------------------------------------
# actual delete
# ---------------------------------------------------------------------------

def test_delete_patient_cascades_requests_and_responses(
    client, db_session, clean_storage
):
    ha = _admin_headers(client, db_session)
    patient_id, _ = _create_patient_with_requests(
        client, db_session, "0990004020", n=3
    )
    db_session.expire_all()
    assert (
        db_session.query(MedicationRequest)
        .filter(MedicationRequest.patient_id == uuid.UUID(patient_id))
        .count()
        == 3
    )

    r = client.delete(f"/admin/users/{patient_id}", headers=ha)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["message"] == "User deleted"
    assert body["deleted"]["medication_requests"] == 3
    assert body["deleted"]["files_to_delete"] == 3

    db_session.expire_all()
    from app.models.user import User
    assert db_session.get(User, uuid.UUID(patient_id)) is None
    assert (
        db_session.query(MedicationRequest)
        .filter(MedicationRequest.patient_id == uuid.UUID(patient_id))
        .count()
        == 0
    )


def test_delete_patient_cascades_notifications(
    client, db_session, clean_storage
):
    ha = _admin_headers(client, db_session)
    patient_id, _ = _create_patient_with_requests(
        client, db_session, "0990004021", n=1
    )
    # Add 5 notifications for the patient.
    db_session.expire_all()
    for i in range(5):
        db_session.add(
            Notification(
                user_id=uuid.UUID(patient_id),
                type="x",
                title=f"t{i}",
                message="m",
                is_read=False,
            )
        )
    db_session.commit()
    assert (
        db_session.query(Notification)
        .filter(Notification.user_id == uuid.UUID(patient_id))
        .count()
        == 5
    )

    r = client.delete(f"/admin/users/{patient_id}", headers=ha)
    assert r.status_code == 200, r.text
    assert r.json()["deleted"]["notifications"] == 5

    db_session.expire_all()
    assert (
        db_session.query(Notification)
        .filter(Notification.user_id == uuid.UUID(patient_id))
        .count()
        == 0
    )


def test_delete_pharmacist_cascades_responses_and_nulls_request_refs(
    client, db_session, clean_storage
):
    ha = _admin_headers(client, db_session)
    pharm_id, _proof_path, request_ids = _create_pharmacist_with_responses(
        db_session, "0990005022"
    )
    # Set one of the responses as the accepted_response for its request.
    db_session.expire_all()
    req_id = request_ids[0]
    req = db_session.get(MedicationRequest, uuid.UUID(req_id))
    from app.models.pharmacy_response import PharmacyResponse

    resp = (
        db_session.query(PharmacyResponse)
        .filter(PharmacyResponse.request_id == uuid.UUID(req_id))
        .first()
    )
    req.accepted_response_id = resp.id
    req.fulfilled_by_response_id = resp.id
    db_session.commit()

    r = client.delete(f"/admin/users/{pharm_id}", headers=ha)
    assert r.status_code == 200, r.text
    assert r.json()["deleted"]["pharmacy_responses"] == 3

    # The request stays (it belongs to a patient), but the response
    # pointers are now NULL.
    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(req_id))
    assert req is not None
    assert req.accepted_response_id is None
    assert req.fulfilled_by_response_id is None
    # And the responses themselves are gone.
    assert (
        db_session.query(PharmacyResponse)
        .filter(PharmacyResponse.pharmacist_id == uuid.UUID(pharm_id))
        .count()
        == 0
    )


def test_delete_admin_role_rejected_with_400(client, db_session):
    ha = _admin_headers(client, db_session)
    from app.core.security import hash_password
    from app.models.user import User as _U

    target = _U(
        name="OtherAdmin",
        phone="0990004023",
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(target)
    db_session.commit()
    r = client.delete(f"/admin/users/{target.id}", headers=ha)
    assert r.status_code == 400, r.text
    assert "admin" in r.json()["detail"].lower()


def test_delete_self_rejected_with_400(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User as _U

    admin = _U(
        name="SoloAdmin",
        phone="0990004024",
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(admin)
    db_session.commit()
    h = client.post(
        "/auth/login",
        json={"phone": "0990004024", "password": "SuperSecret1"},
    )
    assert h.status_code == 200
    ha = {"Authorization": f"Bearer {h.json()['access_token']}"}
    r = client.delete(f"/admin/users/{admin.id}", headers=ha)
    assert r.status_code == 400, r.text
    assert "own" in r.json()["detail"].lower()


def test_delete_missing_user_returns_404(client, db_session):
    ha = _admin_headers(client, db_session)
    r = client.delete(f"/admin/users/{uuid.uuid4()}", headers=ha)
    assert r.status_code == 404, r.text


def test_delete_is_idempotent_first_wins(client, db_session, clean_storage):
    ha = _admin_headers(client, db_session)
    patient_id, _ = _create_patient_with_requests(
        client, db_session, "0990004025", n=1
    )
    r1 = client.delete(f"/admin/users/{patient_id}", headers=ha)
    assert r1.status_code == 200, r1.text
    r2 = client.delete(f"/admin/users/{patient_id}", headers=ha)
    assert r2.status_code == 404, r2.text


def test_delete_anonymizes_audit_actor(client, db_session, clean_storage):
    """The audit row written BEFORE the delete is preserved (with the
    acting admin as ``actor_user_id`` and the deleted user as
    ``entity_id``). Audit rows where the DELETED user was the actor have
    ``actor_user_id`` SET NULL by the FK rule — the row stays,
    anonymous.
    """
    from app.core.security import hash_password
    from app.models.audit_log import AuditLog
    from app.models.user import User as _U

    # Seed an admin with 1 audit row where THEY are the actor (i.e. the
    # admin took some action, then the patient is deleted later — we
    # want the admin's own audit rows to be unaffected).
    # And seed a patient with 1 audit row where the PATIENT is the actor.
    target_phone = "0990004026"
    pat = _U(
        name="ToDelete",
        phone=target_phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(pat)
    db_session.commit()
    db_session.refresh(pat)

    # Audit row 1: patient took some action (e.g. created a request).
    # This row's actor_user_id = patient.id, action = "request_created".
    db_session.add(
        AuditLog(
            actor_user_id=pat.id,
            action="request_created",
            entity_type="medication_request",
            entity_id=uuid.uuid4(),
            details="seeded by test",
        )
    )
    db_session.commit()

    ha = _admin_headers(client, db_session)
    r = client.delete(f"/admin/users/{pat.id}", headers=ha)
    assert r.status_code == 200, r.text

    db_session.expire_all()
    # The seeded audit row's actor_user_id must now be NULL.
    rows = (
        db_session.query(AuditLog)
        .filter(AuditLog.action == "request_created")
        .all()
    )
    assert len(rows) == 1
    assert rows[0].actor_user_id is None  # anonymised
    # The "user_deleted" audit row from the DELETE must be present
    # with actor = the acting admin.
    user_del_rows = (
        db_session.query(AuditLog).filter(AuditLog.action == "user_deleted").all()
    )
    assert len(user_del_rows) == 1
    assert user_del_rows[0].actor_user_id is not None
    assert user_del_rows[0].entity_id == pat.id  # stale pointer preserved


def test_delete_cleans_up_prescription_files(
    client, db_session, clean_storage
):
    ha = _admin_headers(client, db_session)
    patient_id, _ = _create_patient_with_requests(
        client, db_session, "0990004027", n=3
    )
    # Confirm the files exist on disk.
    files = list((_storage_root() / "medication_requests").iterdir())
    assert len([f for f in files if f.is_file()]) == 3

    r = client.delete(f"/admin/users/{patient_id}", headers=ha)
    assert r.status_code == 200, r.text
    assert r.json()["deleted"]["files_to_delete"] == 3

    files_after = list((_storage_root() / "medication_requests").iterdir())
    assert len([f for f in files_after if f.is_file()]) == 0


def test_delete_invalidates_user_cache(
    client, db_session, clean_storage
):
    """After delete, the user's cached auth_info must be gone (no other
    process can authenticate as them via the cache).

    In test environments Redis is unavailable, so ``cache._enabled`` is
    False and ``set_user_auth`` / ``get_user_auth`` are no-ops — we
    verify the behaviour by asserting that ``delete_user_auth`` is called.
    """
    from unittest.mock import patch
    from app.services.cache_service import cache

    ha = _admin_headers(client, db_session)
    patient_id, _ = _create_patient_with_requests(
        client, db_session, "0990004028", n=1
    )

    with patch.object(cache, "delete_user_auth") as mock_delete:
        r = client.delete(f"/admin/users/{patient_id}", headers=ha)
        assert r.status_code == 200, r.text
        mock_delete.assert_called_once_with(patient_id)
