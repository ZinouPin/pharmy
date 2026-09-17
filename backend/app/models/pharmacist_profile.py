import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class PharmacistProfile(Base):
    __tablename__ = "pharmacist_profiles"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        unique=True,
        nullable=False,
    )
    pharmacy_name: Mapped[str] = mapped_column(String(200), nullable=False)
    pharmacy_address: Mapped[str] = mapped_column(String(300), nullable=False)
    # Comma-separated list of 2-digit wilaya codes (e.g. "19,06" for
    # Setif+Bejaia) the pharmacist wants to receive requests from.
    # Empty / NULL for legacy pre-feature rows: those pharmacists see no
    # requests until they re-save their profile (fail-closed, see AGENTS.md).
    wilaya_codes: Mapped[str | None] = mapped_column(String(200), nullable=True)
    proof_document_path: Mapped[str] = mapped_column(String(500), nullable=False)
    # Phone-disclosure feature — admin-managed privilege flag. When True, this
    # pharmacist sees the patient's phone number on incoming medication
    # requests at /requests/active and /requests/search. Defaults to False at
    # creation AND at approval (admins must opt in).
    # Privacy boundary: enforced server-side via the MedicationRequestPublicItem
    # serializer. The raw boolean is NEVER exposed to the pharmacy itself —
    # only the rendered phone number reveals the perk state, via the schema
    # variant selected by request handler.
    phone_perk_granted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=func.false()
    )
    # Navigation perk — admin-managed privilege flag. When True, the patient
    # who accepts this pharmacy's YES response gets a navigation icon on the
    # response card and Google Maps directions auto-open on accept. Uses
    # ``pharmacy_address`` as the destination (no lat/lng needed; Google
    # handles geocoding). Defaults to False; admins must opt in.
    navigation_perk_granted: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=func.false()
    )
    # Admin-controlled GPS location — the AUTHORITATIVE coordinate source
    # for any geographic use. Completely independent from the
    # pharmacist-entered ``pharmacy_address`` (human-readable, patient
    # facing): neither is derived from the other, and editing one never
    # touches the other. NULL for all pre-feature rows until an admin sets
    # it via the admin GPS endpoint; NULL means "no GPS" (never fall back
    # to geocoding the visible address).
    gps_latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    gps_longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Open Services presence — manual flag + heartbeat timestamp.
    # Effective OPEN = approved AND is_open AND last_seen_at within
    # PRESENCE_THRESHOLD_SECONDS (evaluated lazily at read time).
    # Both fail closed: pre-feature rows are CLOSED / never-seen until
    # the pharmacist opts in (PUT /me/open-status) and the app beats
    # (POST /me/presence/heartbeat). ``default=False`` alongside the
    # server default keeps SQLite (tests) working — same pattern as the
    # perk flags above.
    is_open: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=func.false()
    )
    last_seen_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
