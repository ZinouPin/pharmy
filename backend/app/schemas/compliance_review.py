import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class LockStatus(BaseModel):
    locked_by: uuid.UUID | None = None
    locked_by_name: str | None = None
    lock_expires_at: datetime | None = None
    is_current_admin: bool = False
    message: str | None = None


class ComplianceIndicatorResult(BaseModel):
    """Single indicator entry in the AI compliance report."""
    detected: bool = False
    confidence: float = 0.0


class ComplianceReviewListItem(BaseModel):
    id: uuid.UUID
    patient_name: str
    patient_phone: str
    submitted_at: datetime
    waiting_seconds: int
    expires_at: datetime
    seconds_remaining: int
    compliance_status: str | None = None
    compliance_provider: str | None = None
    lock: LockStatus = LockStatus()

    model_config = ConfigDict(from_attributes=True)


class ComplianceReviewDetail(BaseModel):
    id: uuid.UUID
    patient_name: str
    patient_phone: str
    submitted_at: datetime
    expires_at: datetime
    seconds_remaining: int
    description: str | None = None
    compliance_report: dict | None = None
    compliance_provider: str | None = None
    compliance_checked_at: datetime | None = None
    lock: LockStatus
    image_path: str


class ComplianceReviewListResponse(BaseModel):
    items: list[ComplianceReviewListItem]
    total: int


class RejectRequest(BaseModel):
    reason: str | None = None


class ComplianceReviewApprovedResponse(BaseModel):
    message: str
    request_id: uuid.UUID
    status: str = "active"


class ComplianceReviewRedactResponse(BaseModel):
    """Return shape for ``POST /admin/compliance-reviews/{id}/redact``."""
    message: str
    request_id: uuid.UUID
    image_path: str
    status: str = "compliance_review_pending"
