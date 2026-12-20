import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class PushSubscription(Base):
    """One browser Web Push subscription for one user.

    A user may hold several rows (phone + desktop + multiple browsers).
    ``endpoint`` is globally unique (one push-service URL = one row);
    re-subscribing the same endpoint moves ownership to the latest user
    (upsert in the repository).

    Secrets (``p256dh``/``auth``) are opaque browser-generated keys used
    ONLY to encrypt the RFC 8291 payload server-side. They are never
    logged and never returned to any client other than the owner listing
    their own endpoints.
    """

    __tablename__ = "push_subscriptions"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    endpoint: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    p256dh: Mapped[str] = mapped_column(String(255), nullable=False)
    auth: Mapped[str] = mapped_column(String(255), nullable=False)
    user_agent: Mapped[str] = mapped_column(String(512), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
