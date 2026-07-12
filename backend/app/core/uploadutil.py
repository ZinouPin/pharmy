"""Shared upload helpers (F7.1 Part 3).

``check_free_disk`` aborts uploads when the upload volume is low on space.
Extracted from ``MedicationRequestService._check_free_disk`` so every upload
endpoint (medication-request image, pharmacist proof document, …) enforces the
same disk-floor without duplicating the logic.
"""
from pathlib import Path

from fastapi import HTTPException, status

from app.core.config import settings


def check_free_disk() -> None:
    """Abort uploads when free disk on the upload volume is low.

    Prevents a disk-full condition from corrupting a write or taking the whole
    service down. Best-effort: if the volume can't be stat'd (e.g. an unusual
    filesystem), uploads are NOT blocked.
    """
    try:
        import shutil

        upload_root = Path(settings.UPLOAD_DIR)
        # Ensure the dir exists so disk_usage can stat it (otherwise it raises
        # OSError on Windows). The dir is also created lazily in each saver.
        upload_root.mkdir(parents=True, exist_ok=True)
        free = shutil.disk_usage(str(upload_root)).free
    except OSError:
        return
    if free < settings.MIN_FREE_DISK_BYTES:
        raise HTTPException(
            status_code=status.HTTP_507_INSUFFICIENT_STORAGE,
            detail="Server is low on storage. Please try again later.",
        )
