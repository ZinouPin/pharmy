import uuid
from datetime import datetime

from sqlalchemy import DateTime, Index, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class UploadAttempt(Base):
    """Append-only record of a document/image upload attempt (F7.1 Part 3).

    Drives two independent sliding-window rate limiters for upload endpoints:

      * per hashed-IP   — count rows for (ip_hash, kind) where
                          created_at >= now - WINDOW.
      * per identifier  — count rows for (identifier, kind) where
                          created_at >= now - WINDOW.

    The client IP is stored ONLY as a salted SHA-256 hash (same strategy as
    LoginAttempt — see ``app.core.netutil.hash_client_ip``); the raw IP is
    NEVER persisted at rest. ``identifier`` is the caller-supplied key for the
    authenticated-user / submitted-field dimension (e.g. the submitted phone
    for anonymous pharmacist registration, or the user id for an authenticated
    upload). ``kind`` namespaces the limit (e.g. ``"pharmacist_registration"``)
    so one table serves every upload endpoint with independent counters.
    """

    __tablename__ = "upload_attempts"
    __table_args__ = (
        # Hot path: "count attempts for this IP+kind in the last window".
        Index("ix_upload_attempts_ip_kind_created", "ip_hash", "kind", "created_at"),
        Index(
            "ix_upload_attempts_identifier_kind_created",
            "identifier",
            "kind",
            "created_at",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    # SHA-256 hex of (secret || ip); fixed 64 chars. Null when no IP available.
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Caller-supplied identifier for the per-user dimension. NotNull.
    identifier: Mapped[str] = mapped_column(String(64), nullable=False)
    # Namespace for the limit (e.g. "pharmacist_registration"). NotNull.
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
