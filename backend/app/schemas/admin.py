import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _split_csv_codes(v: object) -> list[str]:
    """Split a comma-separated wilaya code string into a list.

    Used as a ``mode='before'`` validator so the admin schemas can be
    built straight from the ORM row (whose column is a CSV String) and
    still expose a clean ``list[str]`` to the frontend.
    """
    if v is None or v == "":
        return []
    if isinstance(v, str):
        return [c for c in v.split(",") if c]
    if isinstance(v, list):
        return list(v)
    return []


class DashboardStats(BaseModel):
    total_users: int
    total_patients: int
    total_pharmacists: int
    pending_pharmacists: int
    active_requests: int
    fulfilled_requests: int
    pending_manual_reviews: int
    approved_manual_reviews: int
    rejected_manual_reviews: int
    expired_manual_reviews: int
    pending_compliance_reviews: int


class PendingPharmacistRead(BaseModel):
    """Pending pharmacist with their profile info (joined)."""

    user_id: uuid.UUID
    name: str
    phone: str
    pharmacy_name: str
    pharmacy_address: str
    wilaya_codes: list[str] = []
    created_at: datetime

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _csv(cls, v: object) -> list[str]:
        return _split_csv_codes(v)

    model_config = ConfigDict(from_attributes=True)


class MessageResponse(BaseModel):
    message: str


class MaintenanceStatusRead(BaseModel):
    enabled: bool


class UserAdminRead(BaseModel):
    id: uuid.UUID
    name: str
    phone: str
    role: str
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UserAdminDetailRead(BaseModel):
    id: uuid.UUID
    name: str
    phone: str
    role: str
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PharmacyAdminRead(BaseModel):
    """Row shape for the /admin/pharmacies list.

    Joins pharmacist_profiles with users — name + phone identify the account,
    phone_perk_granted and navigation_perk_granted are the togglable
    privileges, status carries the approval lifecycle
    (pending/approved/rejected/suspended). ``wilaya_codes`` is the list of
    wilayas the pharmacist wants to receive requests from; empty for legacy
    pre-feature rows (fail-closed).
    """
    user_id: uuid.UUID
    phone: str
    name: str
    pharmacy_name: str
    pharmacy_address: str
    wilaya_codes: list[str] = []
    status: str
    phone_perk_granted: bool
    navigation_perk_granted: bool
    # Admin-controlled GPS coordinates. Independent from the
    # pharmacist-entered ``pharmacy_address``; NULL means "no GPS".
    # Admin-only surface — never added to patient/pharmacist schemas.
    gps_latitude: float | None = None
    gps_longitude: float | None = None
    created_at: datetime

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _csv(cls, v: object) -> list[str]:
        return _split_csv_codes(v)

    model_config = ConfigDict(from_attributes=True)


class PharmacyPerkResponse(BaseModel):
    """Response envelope for the grant/revoke phone-perk endpoints.

    Carries the resulting state plus the operator-facing message so the admin
    UI can confirm without a follow-up GET.

    Two perk fields (``phone_perk_granted`` and ``navigation_perk_granted``)
    are always returned so the admin UI can re-render both columns from a
    single response without a follow-up GET. The message is perk-specific.
    """
    user_id: uuid.UUID
    phone_perk_granted: bool
    navigation_perk_granted: bool
    message: str


class GpsLocationUpdate(BaseModel):
    """Admin-submitted GPS coordinates. Range-validated; independent from
    the pharmacist-entered visible address (never derived, never merged)."""

    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)


class GpsLocationResponse(BaseModel):
    """Resulting GPS state so the admin UI re-renders without a follow-up GET."""

    user_id: uuid.UUID
    gps_latitude: float | None = None
    gps_longitude: float | None = None
    message: str


class DeleteImpactRead(BaseModel):
    """Preflight count of what a user deletion will cascade.

    Returned by ``GET /admin/users/{id}/delete-impact`` so the admin UI can
    show the operator a confirmation dialog with the real numbers (how many
    requests, responses, notifications, files) BEFORE issuing the DELETE.

    Counts are computed against the live DB at request time — a second
    ``GET`` will see the same numbers as a first one unless the data
    changed in between.
    """
    medication_requests: int
    pharmacy_responses: int
    notifications: int
    files_to_delete: int


class UserDeletedCounts(BaseModel):
    """Actual counts after a successful DELETE (the audit trail)."""
    medication_requests: int
    pharmacy_responses: int
    notifications: int
    files_to_delete: int


class UserDeleteResponse(BaseModel):
    """Response envelope for ``DELETE /admin/users/{id}``.

    Carries the success message and the actual cascade counts so the admin
    UI can show "X requests, Y responses, Z files removed" without a second
    call.
    """
    message: str
    deleted: UserDeletedCounts


# --- Photo purge (F11) ---


class AdminPhotoPurgeImpact(BaseModel):
    """Preflight counts for photo-purge operations.

    Returned by ``GET /admin/photos/purge-impact`` so the confirmation dialog
    can show live counts before the admin commits.

    ``total_files`` is the number of non-empty, non-null ``image_path`` values
    on the ``medication_requests`` table. ``stale_files`` is a subset: those
    whose ``created_at`` is past the retention window.
    """
    total_files: int
    stale_files: int


class AdminPhotoPurgeRequest(BaseModel):
    """Body for ``POST /admin/photos/purge-all``.

    The ``confirm`` field is a ``Literal["PURGE ALL"]`` sentinel — a typed-
    string gate that rejects accidental blank POSTs with 422 before the
    handler runs.
    """
    confirm: str


class AdminPhotoPurgeAllResponse(BaseModel):
    message: str
    deleted_prescription_images: int
    duration_seconds: float


class AdminPhotoPurgeStaleResponse(BaseModel):
    message: str
    deleted_prescription_images: int
    duration_seconds: float


# --- Photo preview (F11) ---


class AdminPhotoPreviewItem(BaseModel):
    """One row in the photo-preview table.

    Exposes enough detail for the admin to identify which request owns
    which file, with PII (patient phone/name) since this is admin-only.
    """

    request_id: uuid.UUID
    image_path: str
    created_at: datetime
    age_seconds: int
    patient_id: uuid.UUID
    patient_name: str
    patient_phone: str

    model_config = ConfigDict(from_attributes=True)


class AdminPhotoPreviewResponse(BaseModel):
    """Paginated preview of prescription-image rows on disk.

    ``scope`` echoes the query parameter so the frontend can synchronise
    its tab selection. ``total`` is the number of MEDS rows matching the
    scope (not total on disk). ``retention_seconds`` is the configured
    retention window, echoed so the UI can render "5d 0h".
    """

    scope: str
    total: int
    offset: int
    limit: int
    retention_seconds: int
    items: list[AdminPhotoPreviewItem]
