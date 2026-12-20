"""F7 hardening tests for ``MedicationRequestService.create_request``.

Pins the file-cleanup invariant: when the DB commit fails AFTER the
prescription image has been written to disk, the on-disk file is removed
so the upload volume doesn't grow with orphan bytes that point at
nothing.
"""
from __future__ import annotations

import io
from pathlib import Path

import pytest

from app.models.medication_request import MedicationRequest
from app.models.user import User
from app.services.medication_request_service import MedicationRequestService


def _fake_upload(filename: str = "rx.png", content_type: str = "image/png"):
    """Stand-in for a FastAPI UploadFile: the service reads ``image.file.read()``."""

    class _FakeUpload:
        def __init__(self, data: bytes, name: str, ctype: str) -> None:
            self.filename = name
            self.content_type = ctype
            self.file = io.BytesIO(data)

    return _FakeUpload(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200, filename, content_type)


def test_create_request_cleans_up_orphan_file_on_commit_failure(
    db_session, upload_dir, monkeypatch
):
    """If the DB commit fails, the just-written file is removed.

    Simulated by monkey-patching ``db.commit`` to raise. The file write
    runs first (the real code path), so the assertion is on the file
    being GONE after the exception bubbles.
    """
    # Seed a patient directly (no HTTP round-trip).
    from app.core.security import hash_password

    patient = User(
        name="P",
        phone="0900000001",
        password_hash=hash_password("pw"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(patient)
    db_session.commit()
    db_session.refresh(patient)

    svc = MedicationRequestService(db_session)

    pre_count = sum(1 for _ in upload_dir.glob("medication_requests/*"))

    def _boom():
        raise RuntimeError("simulated commit failure")

    monkeypatch.setattr(svc.db, "commit", _boom)

    with pytest.raises(RuntimeError, match="simulated commit failure"):
        svc.create_request(
            patient=patient,
            image=_fake_upload(),
            description="test",
            with_chifa=False,
            prescription_mode="specific",
            wilaya_codes=["19"],
        )

    # The session is now in a failed state (commit was attempted and raised).
    # Roll back so the test can read clean state.
    db_session.rollback()

    # The file we just wrote must have been removed by the cleanup branch.
    post_count = sum(1 for _ in upload_dir.glob("medication_requests/*"))
    assert post_count == pre_count, (
        "commit() failure left an orphan file on disk — the cleanup branch "
        "did not run or did not find the file"
    )

    # And no DB row was committed.
    assert db_session.query(MedicationRequest).count() == 0
