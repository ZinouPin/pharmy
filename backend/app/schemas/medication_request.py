import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, field_validator

from app.schemas.user import UserPublic, UserWithPhoneRead
from app.types import RequestType


class MedicationRequestRead(BaseModel):
    """Full detail of a medication request.

    Returned only to the owning patient (e.g. /requests/me, /requests/{id}) —
    NOT to pharmacist-facing list/search endpoints, which use
    MedicationRequestPublicItem to avoid leaking patient_id and image_path.
    """

    id: uuid.UUID
    patient_id: uuid.UUID
    image_path: str
    description: str | None
    status: str
    expires_at: datetime
    extension_count: int
    accepted_response_id: uuid.UUID | None
    # Phase 17 — populated only when the responding pharmacist confirmed
    # fulfilment via POST /requests/{id}/confirm-fulfillment. Legacy fulfilled
    # requests (single-step accept) keep these as NULL.
    fulfilled_at: datetime | None = None
    fulfilled_by_response_id: uuid.UUID | None = None
    with_chifa: bool = False
    # Prescription type: "full" (photo only) or "specific" (typed name).
    # NULL for legacy pre-feature rows; the frontend falls back to a
    # description-presence heuristic for those.
    prescription_mode: str | None = None
    # Wilaya codes the patient picked to diffuse this request to
    # (e.g. ["19", "06"] for Setif + Bejaia). Empty for legacy pre-feature
    # rows. Stored on the wire as a list of 2-digit strings; the ORM
    # column is a comma-separated ``String`` for SQLite portability.
    wilaya_codes: list[str] = []
    # Number of times this request has been confirmed. Caps the
    # patient-fulfilled loop at 2 — the third confirm attempt returns
    # 409. Undo doesn't decrement.
    fulfillment_cycles: int = 0
    # Request type discriminator (see app.types.RequestType). Always
    # populated; legacy rows are read back as the default "prescription".
    request_type: RequestType = "prescription"
    created_at: datetime
    # Number of pharmacy_responses (YES + NO) attached to this request.
    # Populated by the patient-list service for `/requests/me`,
    # `/requests/history`, and `/requests/{id}`. Default 0 keeps the
    # schema wire-stable for any caller that doesn't set it.
    response_count: int = 0

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> list[str]:
        """Read the comma-separated form from the ORM column and turn it
        into a list. Empty / None becomes ``[]`` so legacy rows are
        serialised cleanly.
        """
        if v is None or v == "":
            return []
        if isinstance(v, str):
            return [c for c in v.split(",") if c]
        if isinstance(v, list):
            return list(v)
        return []

    model_config = ConfigDict(from_attributes=True)


class MedicationRequestFeedItem(BaseModel):
    """Public-facing item for the pharmacist request feed.

    Deliberately excludes all patient information and the raw image_path.
    """

    id: uuid.UUID
    description: str | None
    image_url: str
    created_at: datetime
    expires_at: datetime
    with_chifa: bool = False
    prescription_mode: str | None = None
    wilaya_codes: list[str] = []
    fulfillment_cycles: int = 0
    # Request type discriminator. The pharmacist feed renders a different
    # icon per type, but the DTO shape is identical.
    request_type: RequestType = "prescription"


class MedicationRequestPublicItem(BaseModel):
    """Privacy-safe list item for pharmacist-facing list/search endpoints.

    Mirrors MedicationRequestFeedItem's privacy guarantees (no patient_id, no
    raw image_path) but carries the full set of fields a pharmacist browsing/
    searching needs (status, extension_count, accepted_response_id). Used by
    /requests/active and /requests/search so those endpoints don't leak the
    same fields the feed intentionally hides.

    ``patient`` carries the patient identity the pharmacy NEEDS to act (name +
    email) but NOT the phone — the pharmacy must hold the phone-perk flag to
    receive the phone via :class:`UserWithPhoneRead`. The router fills this
    field after building the ORM-derived fields, so the phone serialization
    gate is enforced once per request, not at ORM-validation time.
    """

    id: uuid.UUID
    description: str | None
    status: str
    expires_at: datetime
    extension_count: int
    accepted_response_id: uuid.UUID | None
    created_at: datetime
    with_chifa: bool = False
    prescription_mode: str | None = None
    wilaya_codes: list[str] = []
    fulfillment_cycles: int = 0
    # Request type discriminator — the privacy-safe pharmacist DTO carries
    # it so the feed can render distinct icons/tabs without a separate
    # endpoint or a client-side discriminator.
    request_type: RequestType = "prescription"
    patient: UserPublic | UserWithPhoneRead

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> list[str]:
        if v is None or v == "":
            return []
        if isinstance(v, str):
            return [c for c in v.split(",") if c]
        if isinstance(v, list):
            return list(v)
        return []

    model_config = ConfigDict(from_attributes=True)


class PaginatedMedicationRequests(BaseModel):
    items: list[MedicationRequestFeedItem]
    total: int
    page: int
    page_size: int
