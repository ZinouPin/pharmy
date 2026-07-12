import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class LoginAttempt(Base):
    """Append-only record of a login attempt (Objective 2).

    Drives the sliding-window brute-force limiters:

      * per-IP        — count rows for (ip_hash) where success=False and
                        created_at >= now - LOGIN_WINDOW_SECONDS
      * per-identifier — count rows for (identifier) where success=False and
                        created_at >= now - LOGIN_WINDOW_SECONDS

    The client IP is stored as a SHA-256 hash (salted by JWT_SECRET_KEY) so the
    raw IP is not persisted at rest, while still grouping attempts by source.
    ``identifier`` is whatever the user typed in the login form (a phone
    number). It is stored as given because it is already a user-controlled
    identifier and is needed to correlate attempts to accounts.

    Successful logins are also recorded (success=True) so the audit trail is
    complete and the window counters could later be reset on success if desired.
    """

    __tablename__ = "login_attempts"
    __table_args__ = (
        # Hot path: "count failures for this IP/identifier in the last window".
        Index("ix_login_attempts_ip_created", "ip_hash", "created_at"),
        Index(
            "ix_login_attempts_identifier_created", "identifier", "created_at"
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    # SHA-256 hex of (secret || ip); fixed 64 chars. Null when no IP available.
    ip_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Login identifier used (phone number). NotNull — the form always provides one.
    identifier: Mapped[str] = mapped_column(
        String(64), nullable=False, index=True
    )
    success: Mapped[bool] = mapped_column(
        Boolean, nullable=False, server_default=func.false()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    # Optional FK to users; nullable because a failed attempt may target a
    # non-existent identifier (we still want to count it for IP-based throttling).
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
