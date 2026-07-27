"""Phase F9.2 — Prescription image retention sweep + 410 Gone route.

Covers the auto-deletion of on-disk prescription photos after
``PRESCRIPTION_IMAGE_RETENTION_SECONDS`` (default 24h10m). The DB row is
NEVER touched; the file is removed and the ``/requests/{id}/image`` route
returns 410 Gone with ``code=image_expired`` once the bytes are gone.
"""
import io
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.core.storage import _local_singleton
from app.models.medication_request import MedicationRequest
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
    """The directory the LocalStorage singleton was bound to at import time.

    The conftest's per-test ``upload_dir`` fixture monkey-patches
    ``settings.UPLOAD_DIR`` but the singleton was constructed at app import
    time, so the actual disk location for the lifetime of the test process
    is the import-time path. Tests that need to read/write files on disk
    must go through this helper, not the per-test fixture.
    """
    return _local_singleton._base


@pytest.fixture()
def clean_storage():
    """Wipe the storage root's medication_requests subdir before AND after
    the test so cross-test pollution is impossible."""
    root = _storage_root() / "medication_requests"
    if root.exists():
        for f in root.iterdir():
            try:
                f.unlink()
            except FileNotFoundError:
                pass
    yield root
    if root.exists():
        for f in root.iterdir():
            try:
                f.unlink()
            except FileNotFoundError:
                pass


def _create_patient(db_session, phone: str) -> User:
    from app.core.security import hash_password

    u = User(
        name="Pat",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    return u


def _login(client, phone: str) -> dict:
    r = client.post(
        "/auth/login",
        json={"phone": phone, "password": "SuperSecret1"},
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _create_request_with_age(
    client,
    db_session,
    patient_phone: str,
    age: timedelta,
) -> str:
    """Create a request, then rewind its ``created_at`` by ``age``.

    Returns the request id. The image file is left on disk (under the
    LocalStorage singleton's root, ``<root>/medication_requests/<hash>.png``)
    so the test can decide whether to delete it before exercising the sweep.
    """
    _create_patient(db_session, patient_phone)
    h = _login(client, patient_phone)
    r = client.post(
        "/requests",
        headers=h,
        files=_png_upload(),
        data={"description": "for retention test", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    request_id = r.json()["id"]

    req = db_session.get(MedicationRequest, uuid.UUID(request_id))
    assert req is not None
    req.created_at = datetime.now(timezone.utc) - age
    db_session.commit()

    abs_path = _storage_root() / req.image_path
    assert abs_path.is_file(), f"uploaded file missing at {abs_path}"
    return request_id


# ---------------------------------------------------------------------------
# sweep tests
# ---------------------------------------------------------------------------

def test_prescription_image_retention_sweep_deletes_old_file(
    client, db_session, clean_storage
):
    """Sweep deletes the file (and only the file) for any request older than
    the retention window."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg

    request_id = _create_request_with_age(
        client, db_session, "0990009100", age=timedelta(hours=25)
    )
    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(request_id))
    abs_path = _storage_root() / req.image_path
    assert abs_path.is_file()

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = 24 * 3600 + 10 * 60
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig

    assert not abs_path.is_file()
    assert summary["prescription_images"] == 1
    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(request_id))
    assert req is not None
    # image_path is preserved so the 410 branch on the route can use
    # storage.exists() to decide 410 vs 200.
    assert req.image_path != ""


def test_prescription_image_retention_zero_disables(
    client, db_session, clean_storage
):
    """``PRESCRIPTION_IMAGE_RETENTION_SECONDS=0`` is the explicit off-switch."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg

    _create_request_with_age(
        client, db_session, "0990009101", age=timedelta(days=10)
    )
    files = list(clean_storage.iterdir())
    assert len(files) == 1

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = 0
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig

    assert len(list(clean_storage.iterdir())) == 1
    assert summary["prescription_images"] == 0


def test_prescription_image_retention_skips_fresh_requests(
    client, db_session, clean_storage
):
    """A request younger than the retention window is NOT touched."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg

    _create_request_with_age(
        client, db_session, "0990009102", age=timedelta(hours=1)
    )
    files = list(clean_storage.iterdir())
    assert len(files) == 1

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = 24 * 3600 + 10 * 60
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig

    assert len(list(clean_storage.iterdir())) == 1
    assert summary["prescription_images"] == 0


def test_prescription_image_retention_sweep_is_idempotent(
    client, db_session, clean_storage
):
    """Running the sweep twice in a row is a no-op the second time."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg

    _create_request_with_age(
        client, db_session, "0990009103", age=timedelta(hours=48)
    )

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = 24 * 3600 + 10 * 60
    try:
        s1 = RetentionService(db_session).run()
        s2 = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig

    assert s1["prescription_images"] == 1
    assert s2["prescription_images"] == 0


def test_prescription_image_retention_boundary_at_cutoff(
    client, db_session, clean_storage
):
    """The cutoff is strict ``<`` — a request at exactly the boundary stays,
    a request strictly older is deleted."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg

    retention = 24 * 3600 + 10 * 60
    _create_patient(db_session, "0990009104")
    h = _login(client, "0990009104")
    r = client.post(
        "/requests",
        headers=h,
        files=_png_upload(),
        data={"description": "boundary", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201
    rid = r.json()["id"]
    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(rid))
    abs_path = _storage_root() / req.image_path
    # Set created_at to (now - retention + 1s) → strictly within the window
    req.created_at = datetime.now(timezone.utc) - timedelta(seconds=retention - 1)
    db_session.commit()
    assert abs_path.is_file()

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = retention
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig
    assert abs_path.is_file()
    assert summary["prescription_images"] == 0

    # Push the row 1s past the window and re-run.
    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(rid))
    req.created_at = datetime.now(timezone.utc) - timedelta(seconds=retention + 1)
    db_session.commit()

    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = retention
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig
    assert not abs_path.is_file()
    assert summary["prescription_images"] == 1


def test_prescription_image_retention_independent_of_status(
    client, db_session, clean_storage
):
    """The 24h10m sweep fires regardless of the request's status — even on
    fulfilled / expired / cancelled rows. The countdown is absolute from
    ``created_at`` (locked decision in the design doc)."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg

    statuses = ("active", "expired", "cancelled", "fulfilled")
    # Pre-allocate phones in the valid 0XXXXXXXXX range, derived deterministically.
    phones = [
        f"099000{910 + i:04d}" for i in range(len(statuses))
    ]
    for phone, status in zip(phones, statuses):
        rid = _create_request_with_age(
            client, db_session, phone, age=timedelta(hours=30)
        )
        db_session.expire_all()
        req = db_session.get(MedicationRequest, uuid.UUID(rid))
        req.status = status
        db_session.commit()

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = 24 * 3600 + 10 * 60
    try:
        summary = RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig

    assert summary["prescription_images"] == 4


def test_prescription_image_retention_writes_audit(
    client, db_session, clean_storage
):
    """Each successful deletion writes a savepoint-protected audit row."""
    from app.services.retention_service import RetentionService
    from app.core import config as cfg
    from app.models.audit_log import AuditLog

    _create_request_with_age(
        client, db_session, "0990009200", age=timedelta(hours=25)
    )

    orig = cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
    cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = 24 * 3600 + 10 * 60
    try:
        RetentionService(db_session).run()
    finally:
        cfg.settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS = orig

    rows = (
        db_session.query(AuditLog)
        .filter(AuditLog.action == "request_image_expired")
        .all()
    )
    assert len(rows) == 1, [r.action for r in rows]
    assert rows[0].entity_type == "medication_request"


# ---------------------------------------------------------------------------
# route 410 tests
# ---------------------------------------------------------------------------

def test_get_request_image_returns_200_when_file_present(
    client, db_session, clean_storage
):
    """A fresh request still serves the image normally."""
    _create_patient(db_session, "0990009201")
    h = _login(client, "0990009201")
    r = client.post(
        "/requests",
        headers=h,
        files=_png_upload(),
        data={"description": "fresh", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201
    rid = r.json()["id"]

    r2 = client.get(f"/requests/{rid}/image", headers=h)
    assert r2.status_code == 200, r2.text
    assert r2.headers["content-type"].startswith("image/")


def test_get_request_image_returns_410_when_file_deleted(
    client, db_session, clean_storage
):
    """A request whose photo was auto-deleted returns 410 with code=image_expired."""
    _create_patient(db_session, "0990009202")
    h = _login(client, "0990009202")
    r = client.post(
        "/requests",
        headers=h,
        files=_png_upload(),
        data={"description": "expired photo", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201
    rid = r.json()["id"]

    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(rid))
    abs_path = _storage_root() / req.image_path
    assert abs_path.is_file()
    abs_path.unlink()

    r2 = client.get(f"/requests/{rid}/image", headers=h)
    assert r2.status_code == 410, r2.text
    assert "auto-deleted" in r2.json()["detail"].lower()
    assert r2.headers.get("X-Error-Code") == "image_expired"


def test_get_request_image_410_does_not_leak_existence_to_out_of_scope(
    client, db_session, clean_storage
):
    """Out-of-scope callers still get 404 (not 410) when the request is not
    visible to them — the privacy boundary wins over the 410 branch.

    Concretely: an approved pharmacist from a wilaya that does NOT overlap
    the request's wilaya must still get 404, not 410, even after the photo
    has been auto-deleted. 410 reveals the request exists; 404 hides it.
    """
    from app.core.security import hash_password
    from app.models.pharmacist_profile import PharmacistProfile

    # Patient + request in wilaya 19.
    _create_patient(db_session, "0990009203")
    h = _login(client, "0990009203")
    r = client.post(
        "/requests",
        headers=h,
        files=_png_upload(),
        data={"description": "in 19", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201
    rid = r.json()["id"]

    # Approved pharmacist in wilaya 16 (Alger).
    pharm = User(
        name="OutOfScope",
        phone="0990009204",
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(pharm)
    db_session.flush()
    db_session.add(
        PharmacistProfile(
            user_id=pharm.id,
            pharmacy_name="Alger Pharmacy",
            pharmacy_address="Rue Didouche Mourad",
            proof_document_path="pharmacist_documents/seed.png",
            wilaya_codes=",16,",
        )
    )
    db_session.commit()

    # Delete the file to trigger the 410 branch (if the auth had passed).
    db_session.expire_all()
    req = db_session.get(MedicationRequest, uuid.UUID(rid))
    (_storage_root() / req.image_path).unlink()

    # The out-of-scope pharmacist must still get 404, not 410.
    ph_h = _login(client, "0990009204")
    r2 = client.get(f"/requests/{rid}/image", headers=ph_h)
    assert r2.status_code == 404, r2.text


# ---------------------------------------------------------------------------
# health_service.retention_ok() wire format (F10 admin System page)
# ---------------------------------------------------------------------------
#
# The admin /admin/system readiness card reads /health/ready.checks.retention
# and renders the value. A fresh deploy that has not yet completed a sweep
# must NOT render red — that would be a false alarm. Instead it must report
# "next_sweep_in:<seconds>" so the operator sees "sweep is healthy, just
# hasn't ticked yet". See frontend/src/pages/admin/system.tsx.

def _reset_sweep_info() -> None:
    """Force a clean ``_last_sweep_info`` so each test starts from a known
    state. ``datetime.now(...)`` semantics make the assertions stable.
    """
    from app.services.retention_service import RetentionService

    RetentionService._last_sweep_info = {
        "last_run_at": None,
        "deleted": 0,
        "interval_seconds": 0,
        "started_at": None,
    }


def test_retention_ok_emits_next_sweep_in_marker_on_fresh_process():
    """``retention_ok`` returns (True, 'next_sweep_in:N') when the sweep
    has not run yet but the scheduler is enabled."""
    from app.core import config as cfg
    from app.services.health_service import retention_ok
    from app.services.retention_service import RetentionService

    _reset_sweep_info()
    # 24h interval, process started 1h ago → ~23h until next sweep.
    started = datetime.now(timezone.utc) - timedelta(hours=1)
    RetentionService._last_sweep_info["started_at"] = started
    orig = cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS
    cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS = 86400
    try:
        ok, detail = retention_ok()
        assert ok is True
        assert detail.startswith("next_sweep_in:"), detail
        seconds = int(detail.split(":", 1)[1])
        # next_at = started + 24h. With started = now-1h, next_at = now+23h.
        # Allow a small tolerance for the time elapsed between the
        # ``started`` snapshot above and the call to ``retention_ok()``.
        assert 82700 <= seconds <= 82800, seconds
    finally:
        cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS = orig


def test_retention_ok_emits_disabled_when_interval_is_zero():
    """``SCHEDULER_CLEANUP_INTERVAL_SECONDS=0`` is the explicit off-switch.
    The readiness card must report "disabled" (valid config, not a fault)."""
    from app.core import config as cfg
    from app.services.health_service import retention_ok
    from app.services.retention_service import RetentionService

    _reset_sweep_info()
    orig = cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS
    cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS = 0
    try:
        ok, detail = retention_ok()
        assert ok is True
        assert detail == "disabled"
    finally:
        cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS = orig


def test_retention_ok_preserves_ok_summary_after_sweep():
    """After a sweep has run, the wire format stays the same
    (``ok (N files Tago)``)."""
    from app.services.health_service import retention_ok
    from app.services.retention_service import RetentionService

    _reset_sweep_info()
    RetentionService._last_sweep_info["last_run_at"] = datetime.now(
        timezone.utc
    ) - timedelta(hours=8)
    RetentionService._last_sweep_info["deleted"] = 5
    ok, detail = retention_ok()
    assert ok is True
    assert detail == "ok (5 files 8h ago)", detail


def test_retention_ok_falls_back_to_no_sweep_yet_after_first_tick():
    """When the scheduled first tick is in the past but the sweep still
    has not run, ``retention_ok`` returns the legacy ``no_sweep_yet``
    marker so a real scheduler-stuck fault is visible in the UI rather
    than a misleading "next_sweep_in:0"."""
    from app.core import config as cfg
    from app.services.health_service import retention_ok
    from app.services.retention_service import RetentionService

    _reset_sweep_info()
    # Process started 48h ago, interval is 24h. We are 24h past the
    # first scheduled tick. The sweep still has not run.
    RetentionService._last_sweep_info["started_at"] = (
        datetime.now(timezone.utc) - timedelta(hours=48)
    )
    orig = cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS
    cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS = 86400
    try:
        ok, detail = retention_ok()
        assert ok is True
        assert detail == "no_sweep_yet", detail
    finally:
        cfg.settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS = orig

