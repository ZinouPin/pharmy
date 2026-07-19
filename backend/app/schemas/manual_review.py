import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class LockStatus(BaseModel):
    locked_by: uuid.UUID | None = None
    locked_by_name: str | None = None
    lock_expires_at: datetime | None = None
    is_current_admin: bool = False
    message: str | None = None


class ManualReviewListItem(BaseModel):
    id: uuid.UUID
    patient_name: str
    patient_phone: str
    submitted_at: datetime
    waiting_seconds: int
    expires_at: datetime
    seconds_remaining: int
    lock: LockStatus = LockStatus()

    model_config = ConfigDict(from_attributes=True)


class ManualReviewDetail(BaseModel):
    id: uuid.UUID
    patient_name: str
    patient_phone: str
    submitted_at: datetime
    expires_at: datetime
    seconds_remaining: int
    description: str | None = None
    lock: LockStatus
    image_path: str  # storage key, served by the image endpoint


class ManualReviewListResponse(BaseModel):
    items: list[ManualReviewListItem]
    total: int


class RejectRequest(BaseModel):
    reason: str | None = None


class ManualReviewApprovedResponse(BaseModel):
    message: str
    request_id: uuid.UUID
    status: str = "active"


class ManualReviewRedactResponse(BaseModel):
    """Return shape for ``POST /admin/manual-reviews/{id}/redact``.

    Status stays ``pending_manual_review`` — the admin still has to
    Approve or Reject. The new ``image_path`` is what the patient-visible
    surfaces will resolve to next time the image is requested.
    """
    message: str
    request_id: uuid.UUID
    image_path: str
    status: str = "pending_manual_review"
