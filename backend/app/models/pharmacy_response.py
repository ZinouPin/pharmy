import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, UniqueConstraint, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class PharmacyResponse(Base):
    __tablename__ = "pharmacy_responses"
    __table_args__ = (
        UniqueConstraint(
            "request_id",
            "pharmacist_id",
            name="uq_response_request_pharmacist",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    request_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("medication_requests.id", ondelete="CASCADE"),
        nullable=False,
        index=True,  # F9.2: parity with ix_resp_request_id (migration f2b3c4d5e6f7)
    )
    pharmacist_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,  # F9.2: parity with ix_resp_pharmacist_id (migration f2b3c4d5e6f7)
    )
    response_status: Mapped[str] = mapped_column(String(20), nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
