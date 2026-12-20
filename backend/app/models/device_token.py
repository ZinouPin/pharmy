import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base

#: Platforms accepted by the /devices API. `browser` is intentionally
#: absent — browser endpoints live in `push_subscriptions` (Web Push).
DEVICE_PLATFORMS = frozenset({"android", "windows"})


class DeviceToken(Base):
    """One native-app push destination for one user.

    A user may hold many rows (phone + PC + reinstalls). ``token`` is
    globally unique (one FCM registration token / WNS channel URI = one
    row); re-registering the same token moves ownership to the latest
    user (upsert in the repository), exactly like push-subscription
    endpoints.

    Tokens are bearer-ish secrets: never logged, never returned except
    to the owning user listing their own devices.
    """

    __tablename__ = "device_tokens"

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
    platform: Mapped[str] = mapped_column(String(16), nullable=False)
    token: Mapped[str] = mapped_column(Text, nullable=False, unique=True)
    app_version: Mapped[str] = mapped_column(
        String(64), nullable=False, default="", server_default=""
    )
    last_seen: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
