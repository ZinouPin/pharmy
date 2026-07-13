import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class MedicationRequest(Base):
    __tablename__ = "medication_requests"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,  # F9.2: parity with ix_med_req_patient_id (migration f2b3c4d5e6f7)
    )
    image_path: Mapped[str] = mapped_column(String(500), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Lifecycle: active → pending_fulfillment → fulfilled | expired | cancelled.
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    extension_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )
    accepted_response_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        # use_alter=True breaks the medication_requests <-> pharmacy_responses
        # FK cycle so create_all/drop_all can order the tables deterministically
        # on dialects (e.g. SQLite) without native ALTER TABLE cycle handling.
        ForeignKey("pharmacy_responses.id", use_alter=True, name="fk_med_req_accepted_response", ondelete="SET NULL"),
        nullable=True,
        # Indexed: the feed/detail mapper resolves the accepted pharmacist via
        # this column, and ON DELETE SET NULL on pharmacy_responses scans it.
        index=True,
    )
    # Phase 17 — set when the responding pharmacist confirms fulfilment via
    # POST /requests/{id}/confirm-fulfillment. NULL on legacy fulfilled rows
    # and on every other status.
    fulfilled_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    fulfilled_by_response_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey(
            "pharmacy_responses.id",
            use_alter=True,
            name="fk_med_req_fulfilled_by_response",
            ondelete="SET NULL",
        ),
        nullable=True,
        # Indexed for the ON DELETE SET NULL FK action on pharmacy_responses
        # (otherwise a full-table-scan on every response delete).
        index=True,
    )
    # Patient-side fulfilment loop. Bumped by 1 on every successful
    # confirm (either party). The confirm endpoint caps at < 2 cycles so
    # the 3rd confirm attempt returns 409 — undo doesn't decrement.
    # Mirrors the existing `extension_count` default-0 pattern.
    fulfillment_cycles: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    with_chifa: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default=func.false()
    )
    # Prescription type chosen at creation time:
    #   "full"     — the patient uploaded a photo of the entire prescription;
    #                no typed description is required.
    #   "specific" — the patient typed a medication name; description is
    #                required and non-empty.
    # NULL for legacy pre-feature rows; the frontend falls back to the
    # description-presence heuristic for those.
    prescription_mode: Mapped[str | None] = mapped_column(
        String(16), nullable=True, default=None
    )
    # Comma-separated 2-digit wilaya codes the patient picked to diffuse
    # this request to. Empty for legacy pre-feature rows (which are then
    # invisible to the new feed, by design — see AGENTS.md).
    wilaya_codes: Mapped[str] = mapped_column(
        String(200), nullable=False, default="", server_default=""
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
