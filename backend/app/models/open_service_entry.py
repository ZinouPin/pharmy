"""Admin-curated Open Services directory entries (dentist/doctor/clinic).

One row = one location: a patient-facing visible address plus an
admin-controlled GPS point. The two are independent — editing one never
touches the other, and the visible address is never geocoded.

Single table with an explicit ``kind`` discriminator (rather than three
tables) because all three kinds share the exact same shape; doctor vs
clinic stay distinct values per spec. ``is_open`` is the admin
availability flag (fail-closed FALSE); ``is_active`` is the admin
soft-disable (inactive rows never surface anywhere).
"""
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, Index, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class OpenServiceEntry(Base):
    __tablename__ = "open_service_entries"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    # 'dentist' | 'doctor' | 'clinic'. Validated at the service layer
    # against ENTRY_KINDS (defence in depth with the schema Literal).
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    # Admin-entered contact number (may be +213 international format —
    # intentionally NOT restricted to the 0XXXXXXXXX account-phone
    # shape; length-bounded only).
    phone: Mapped[str] = mapped_column(String(32), nullable=False)
    specialty: Mapped[str | None] = mapped_column(String(200), nullable=True)
    clinic_name: Mapped[str | None] = mapped_column(String(200), nullable=True)
    description: Mapped[str | None] = mapped_column(String(2000), nullable=True)
    # Patient-facing visible address. Never geocoded, never derived.
    address: Mapped[str] = mapped_column(String(300), nullable=False)
    # Admin GPS. NULL = no GPS (directions fall back to the address).
    # Never exposed on patient DTOs.
    gps_latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    gps_longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    wilaya_code: Mapped[str] = mapped_column(String(2), nullable=False)
    is_open: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=func.false()
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default=func.true()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    __table_args__ = (
        Index(
            "ix_open_service_entries_lookup",
            "kind",
            "wilaya_code",
            "is_open",
            "is_active",
        ),
    )
