"""Storage abstraction (Phase F8.17).

This module defines a thin, stable interface for file storage. The current
implementation is :class:`LocalStorage` (writes to the local filesystem
under ``settings.UPLOAD_DIR``). Future implementations — Amazon S3,
Cloudflare R2, MinIO, etc. — implement the same interface and slot in via
the ``STORAGE_BACKEND`` setting (default: ``"local"``).

Design rules
============
* **No business logic changes.** Callers continue to receive a relative
  path (object key) and pass it back to fetch later. The DB schema is
  unchanged — the relative path is the storage key.
* **One interface, many drivers.** :class:`Storage` is a ``Protocol``;
  the dependency injection helper returns the configured implementation.
* **Same upload subdirectory layout.** The local implementation writes to
  ``<UPLOAD_DIR>/<subdir>/<hash>.<ext>`` — exactly the layout every
  existing call site assumes. An S3 implementation writes to a key of the
  same shape: ``<subdir>/<hash>.<ext>``.

Migrating to S3 later
=====================
1. Implement :class:`S3Storage` (use ``boto3`` or ``aioboto3``).
2. Set ``STORAGE_BACKEND=s3`` in the environment.
3. Provide ``S3_BUCKET``, ``S3_REGION``, ``S3_ACCESS_KEY_ID``,
   ``S3_SECRET_ACCESS_KEY`` (see :file:`.env.production.example`).
4. Run a one-off migration script that copies existing local files into
   the bucket under the same relative key. DB rows do not change.
5. Remove the local files; point the local volume at empty (or delete it
   entirely once the migration is verified).

No application code is touched in step 5.
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Optional, Protocol, runtime_checkable

from app.core.config import settings


# ---------------------------------------------------------------------------
# Exceptions
# ---------------------------------------------------------------------------
class StorageError(RuntimeError):
    """Base class for storage-layer failures."""


class StorageNotFoundError(StorageError):
    """Raised when a key does not exist in the configured backend."""


class StoragePermissionError(StorageError):
    """Raised when the configured backend denies an operation."""


# ---------------------------------------------------------------------------
# Interface
# ---------------------------------------------------------------------------
@runtime_checkable
class Storage(Protocol):
    """The single interface every storage backend implements."""

    def save(self, subdir: str, filename: str, source_path: str) -> str:
        """Persist ``source_path`` under ``subdir/filename``; return the key.

        The key is what the caller stores in the DB. For the local
        implementation it is the relative path; for S3 it is the object
        key. Either way it is opaque to the caller.
        """
        ...

    def open(self, key: str) -> bytes:
        """Read the bytes for ``key``. Raises StorageNotFoundError if absent."""
        ...

    def delete(self, key: str) -> None:
        """Remove ``key``. Idempotent: missing keys are not an error."""
        ...

    def exists(self, key: str) -> bool:
        """True iff ``key`` is present in the backend."""
        ...

    def absolute_path(self, key: str) -> Optional[str]:
        """Return a local filesystem path for the key, or None.

        Only the local backend can satisfy this; remote backends return
        None (callers that need a local path should use :meth:`open` and
        write to a tempfile). This method exists for the FileResponse-
        based routes (which currently assume local storage).
        """
        ...


# ---------------------------------------------------------------------------
# Local implementation (current behaviour, unchanged)
# ---------------------------------------------------------------------------
class LocalStorage:
    """Filesystem-backed storage under ``settings.UPLOAD_DIR``."""

    def __init__(self, base_dir: Optional[str] = None) -> None:
        self._base = Path(base_dir or settings.UPLOAD_DIR).resolve()

    def _resolve(self, key: str) -> Path:
        # Defence in depth: never let a caller-provided key escape the base.
        # The same logic the rest of the app uses; lifted here so the
        # storage layer is the single place path resolution happens.
        candidate = (self._base / key).resolve()
        try:
            candidate.relative_to(self._base)
        except ValueError as e:
            raise StoragePermissionError(f"key {key!r} escapes storage root") from e
        return candidate

    def save(self, subdir: str, filename: str, source_path: str) -> str:
        key = f"{subdir.rstrip('/')}/{filename.lstrip('/')}"
        target = self._resolve(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        # Use copy2 to preserve mtime (not security-relevant; useful for
        # debugging "when was this uploaded").
        shutil.copy2(source_path, target)
        return key

    def open(self, key: str) -> bytes:
        target = self._resolve(key)
        if not target.is_file():
            raise StorageNotFoundError(key)
        with target.open("rb") as f:
            return f.read()

    def delete(self, key: str) -> None:
        target = self._resolve(key)
        try:
            target.unlink()
        except FileNotFoundError:
            pass  # idempotent

    def exists(self, key: str) -> bool:
        # A traversal / escape attempt is semantically "not present" from
        # the caller's point of view. The check raises StoragePermissionError
        # which we map to False so routes return 404 (not 500) on tampered
        # DB-stored keys — this preserves the defence-in-depth semantics
        # of the pre-F8.6 implementation while staying backend-agnostic.
        try:
            return self._resolve(key).is_file()
        except StoragePermissionError:
            return False

    def absolute_path(self, key: str) -> Optional[str]:
        return str(self._resolve(key))


# ---------------------------------------------------------------------------
# Future: S3 / R2 implementation (skeleton, not wired in)
# ---------------------------------------------------------------------------
class S3Storage:
    """S3 / R2 / MinIO backend (Phase F8.17 future work).

    Not enabled by default. To turn on:

        STORAGE_BACKEND=s3
        S3_BUCKET=pharmy-uploads
        S3_REGION=auto   # Cloudflare R2
        S3_ACCESS_KEY_ID=...
        S3_SECRET_ACCESS_KEY=...
        S3_ENDPOINT_URL=https://<account>.r2.cloudflarestorage.com  # R2 only

    This skeleton is intentionally minimal — it shows the shape of the
    implementation without dragging in ``boto3`` as a hard dependency.
    Wire it in when migrating.
    """

    def __init__(self) -> None:
        # Lazy import keeps the rest of the app free of an unused dep.
        try:
            import boto3  # type: ignore[import-not-found]
            from botocore.config import Config  # type: ignore[import-not-found]
        except ImportError as e:
            raise StorageError(
                "S3Storage requires boto3; add it to requirements.txt before "
                "setting STORAGE_BACKEND=s3"
            ) from e

        kwargs = {
            "region_name": os.environ.get("S3_REGION", "us-east-1"),
        }
        endpoint = os.environ.get("S3_ENDPOINT_URL")
        if endpoint:
            kwargs["endpoint_url"] = endpoint
        if os.environ.get("S3_ACCESS_KEY_ID") and os.environ.get("S3_SECRET_ACCESS_KEY"):
            kwargs["aws_access_key_id"] = os.environ["S3_ACCESS_KEY_ID"]
            kwargs["aws_secret_access_key"] = os.environ["S3_SECRET_ACCESS_KEY"]

        self._client = boto3.client("s3", **kwargs, config=Config(retries={"max_attempts": 3}))
        self._bucket = os.environ.get("S3_BUCKET", "")

    def save(self, subdir: str, filename: str, source_path: str) -> str:
        key = f"{subdir.rstrip('/')}/{filename.lstrip('/')}"
        self._client.upload_file(source_path, self._bucket, key)
        return key

    def open(self, key: str) -> bytes:
        try:
            obj = self._client.get_object(Bucket=self._bucket, Key=key)
        except self._client.exceptions.NoSuchKey as e:
            raise StorageNotFoundError(key) from e
        return obj["Body"].read()

    def delete(self, key: str) -> None:
        self._client.delete_object(Bucket=self._bucket, Key=key)

    def exists(self, key: str) -> bool:
        try:
            self._client.head_object(Bucket=self._bucket, Key=key)
            return True
        except self._client.exceptions.ClientError:
            return False

    def absolute_path(self, key: str) -> Optional[str]:
        return None  # S3 has no local path; callers must use open().


# ---------------------------------------------------------------------------
# Dependency injection
# ---------------------------------------------------------------------------
def get_storage() -> Storage:
    """Return the configured storage backend.

    The backend is selected by the ``STORAGE_BACKEND`` env var; default
    is ``"local"`` (matches the current behaviour). The ``LocalStorage``
    singleton is constructed at import time; the ``S3Storage`` singleton
    is constructed lazily on first use so projects that never set
    ``STORAGE_BACKEND=s3`` do not need ``boto3`` installed.
    """
    backend = os.environ.get("STORAGE_BACKEND", "local").lower()
    if backend == "local":
        return _local_singleton
    if backend == "s3":
        global _s3_singleton
        if _s3_singleton is None:
            _s3_singleton = S3Storage()
        return _s3_singleton
    raise StorageError(f"unknown STORAGE_BACKEND {backend!r}; expected 'local' or 's3'")


_local_singleton: LocalStorage = LocalStorage()
_s3_singleton: S3Storage | None = None


# ---------------------------------------------------------------------------
# Streamed-download helper (Phase F8.6 Part 1)
# ---------------------------------------------------------------------------
def open_to_tempfile(key: str) -> tuple[str, "BackgroundTask"]:
    """Read ``key`` and write it to a tempfile. Return ``(tmp_path, cleanup)``.

    For backends that can satisfy ``absolute_path`` (today: ``LocalStorage``)
    the caller should use :meth:`Storage.absolute_path` directly with
    ``FileResponse`` to avoid the tempfile round-trip. This helper exists
    for the S3 case (and any future remote backend): the bytes are
    downloaded into a tempfile which is then served by ``FileResponse``
    and unlinked via a FastAPI ``BackgroundTask`` once the response is
    sent.

    The tempfile is created in the system temp directory with a
    deterministic prefix so ``os.unlink`` can always find it. The
    returned ``BackgroundTask`` is bound to that exact path.

    Callers should not import this directly; the
    :mod:`app.routers` modules have a small inline wrapper because
    they need to keep their FastAPI dependency surface flat.
    """
    import os
    import tempfile
    from pathlib import Path as _P
    from starlette.background import BackgroundTask

    data = get_storage().open(key)
    suffix = _P(key).suffix or ""
    fd, tmp_path = tempfile.mkstemp(prefix="pharmy-storage-", suffix=suffix)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
    except Exception:
        # Best-effort cleanup if the write fails.
        try:
            os.unlink(tmp_path)
        except FileNotFoundError:
            pass
        raise
    return tmp_path, BackgroundTask(os.unlink, tmp_path)
