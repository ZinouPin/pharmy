"""Pydantic wire types for the Admin Operations & Analytics Dashboard.

All schemas are read-only DTOs. The dashboard never mutates state
(existing admin review flows are still used for that — see
``/admin/compliance-reviews`` and ``/admin/manual-reviews``).
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# Literal types match the audit action values emitted by the existing
# services. Adding a new value here is wire-stable; the client renders
# unknown values as "Other" with a neutral tone.
AdminEventKind = Literal[
    "request_created",
    "request_prescription_created",
    "request_medication_created",
    "ai_compliance_completed",
    "request_entered_manual_review",
    "request_entered_compliance_review",
    "manual_review_approved",
    "manual_review_rejected",
    "manual_review_expired",
    "compliance_review_approved",
    "compliance_review_rejected",
    "compliance_review_expired",
    "pharmacist_response_yes",
    "pharmacist_response_no",
    "request_fulfilled",
    "request_cancelled",
    "request_expired",
    "pharmacist_approved",
    "pharmacist_rejected",
    "request_deleted_by_admin",
    "image_replaced_by_admin",
]


# --- KPI counts -----------------------------------------------------------


class OperationsKpis(BaseModel):
    """The 10 KPI cards the dashboard renders at the top.

    All counts are absolute (not deltas) and computed live from the
    database — no caching, no estimates. The ``today``, ``this_week``
    and ``this_month`` fields are aligned to the server's UTC clock.
    """

    total_prescription_requests: int
    total_medication_requests: int
    total_requests: int
    pending_requests: int
    accepted_requests: int
    rejected_requests: int
    fulfilled_requests: int
    compliance_review_requests: int
    today_requests: int
    this_week_requests: int
    this_month_requests: int


# --- Charts ---------------------------------------------------------------


class StatusDistribution(BaseModel):
    """One bucket per request status. Drives the bar chart on the
    dashboard. ``count`` is the number of requests currently in that
    status (live snapshot, no date filter)."""

    status: str
    count: int


class DailyTrendPoint(BaseModel):
    """One row per day in the request trend line chart. The
    ``request_type`` label is included so the chart can render two
    series (prescription + medication) on the same axis. ``count`` is
    requests CREATED on that day (UTC)."""

    day: str  # ISO date (YYYY-MM-DD)
    count: int
    request_type: Literal["prescription", "medication", "all"]


class PerformanceMetrics(BaseModel):
    """Time-to-X averages for the dashboard. ``None`` is rendered as
    "—" on the frontend when no qualifying rows exist for the window.
    Values are seconds."""

    avg_seconds_to_first_response: float | None
    avg_seconds_to_fulfillment: float | None
    avg_seconds_total_completion: float | None
    fulfillment_rate: float  # 0..1
    rejection_rate: float  # 0..1
    compliance_review_rate: float  # 0..1


class AiAnalytics(BaseModel):
    """AI Compliance-review performance over the date window.

    ``admin_approved_after_ai`` counts requests that the AI flagged
    (``compliance_status='approved'``) AND the admin then approved
    (``compliance_review_approved`` audit row). ``admin_rejected`` is
    the mirror. ``true_positive_rate`` is ``approved / (approved +
    rejected)``; ``false_positive_rate`` is the inverse.
    """

    total_ai_analyses: int
    compliance_reviews_triggered: int
    admin_approved_after_ai: int
    admin_rejected_after_ai: int
    true_positive_rate: float
    false_positive_rate: float


# --- Top pharmacies -------------------------------------------------------


class TopPharmacyItem(BaseModel):
    """One row of the top-pharmacies leaderboard.

    Rate fields are in [0, 1] (``None`` = no qualifying responses).
    ``avg_response_seconds`` is the mean time from request creation
    to this pharmacy's first response (in seconds)."""

    pharmacist_id: uuid.UUID
    pharmacy_name: str
    total_responses: int
    yes_responses: int
    fulfilled_count: int
    distinct_requests: int
    fulfillment_rate: float | None
    acceptance_rate: float | None
    avg_response_seconds: float | None


class TopPharmaciesResponse(BaseModel):
    items: list[TopPharmacyItem]


# --- System health --------------------------------------------------------


HealthStatus = Literal["healthy", "warning", "critical", "unknown", "not_applicable", "disabled"]


class HealthCard(BaseModel):
    """One card in the system health row.

    ``status`` is one of:
      * ``healthy`` — service is up and passing its check
      * ``warning`` — service is up but degraded (e.g. high error rate)
      * ``critical`` — service is down (e.g. DB unreachable)
      * ``unknown`` — the check returned no answer (Redis disabled etc.)
      * ``disabled`` — feature is intentionally off (e.g. AI not configured)
      * ``not_applicable`` — service doesn't apply to this deployment
        (e.g. server-side OCR — OCR is client-side per BUSINESS_RULES §9)
    """

    key: str
    label: str
    status: HealthStatus
    value: str | None = None
    detail: str | None = None


class SystemHealthSnapshot(BaseModel):
    """Aggregated health row returned by ``GET /admin/operations/health``."""

    cards: list[HealthCard]
    active_pharmacists: int
    active_users: int
    queue_pending_manual_reviews: int
    queue_pending_compliance_reviews: int
    queue_unassigned_active: int
    avg_api_response_ms: float | None
    error_rate_24h: float | None
    snapshot_at: datetime


# --- Events (live feed) ---------------------------------------------------


class AdminEvent(BaseModel):
    """One row in the Live Operations Feed.

    Drawn from ``audit_logs`` (immutable) + derived from
    ``medication_requests`` columns for creation / lifecycle events.
    The ``id`` is a stable composite that dedupes across the SSE
    stream and the historical page (``"<entity_id>:<seq>"`` for
    audit-derived events; the UUID itself for derived ones)."""

    id: str
    kind: AdminEventKind
    title: str
    description: str
    request_id: uuid.UUID | None
    request_type: Literal["prescription", "medication"] | None
    pharmacy_name: str | None
    assigned_pharmacist: str | None
    actor_name: str | None
    occurred_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AdminEventListResponse(BaseModel):
    items: list[AdminEvent]
    next_cursor: str | None
    has_more: bool


# --- Operations dashboard payload ----------------------------------------


class OperationsDashboardResponse(BaseModel):
    """The full dashboard payload returned by ``GET /admin/operations/dashboard``.

    Bounded by the date filter (default = last 30 days). Trend and
    distribution arrays are empty (not omitted) when no data exists,
    so the client can render zero-state without null-checks.
    """

    kpis: OperationsKpis
    status_distribution: list[StatusDistribution]
    daily_trend: list[DailyTrendPoint]
    performance: PerformanceMetrics
    ai_analytics: AiAnalytics
    top_pharmacies: list[TopPharmacyItem]
    date_from: datetime
    date_to: datetime


# --- Admin-shaped list (every request) -----------------------------------


class AdminRequestListItem(BaseModel):
    """One row of the admin "Every Request" table.

    ``response_count`` is the live COUNT(*) of pharmacy_responses
    (yes + no), batched in a single GROUP BY query for the whole
    page. ``patient_name`` and ``patient_phone`` are admin-only —
    admins have full user visibility per the existing
    ``UserAdminDetailRead`` contract."""

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_name: str | None
    patient_phone: str | None
    status: str
    request_type: Literal["prescription", "medication"]
    prescription_mode: str | None
    with_chifa: bool
    wilaya_codes: list[str] = []
    description: str | None
    expires_at: datetime
    created_at: datetime
    fulfilled_at: datetime | None
    fulfillment_cycles: int
    response_count: int = 0
    image_path: str | None = None
    has_compliance_report: bool = False

    model_config = ConfigDict(from_attributes=True)


class AdminRequestListResponse(BaseModel):
    items: list[AdminRequestListItem]
    total: int
    limit: int
    offset: int


# --- Admin request detail (read-only) ------------------------------------


class AdminTimelineEntry(BaseModel):
    """One row in the per-request timeline.

    Derived from the immutable ``audit_logs`` table — every status
    transition, every admin action, every pharmacist response. The
    ``kind`` discriminates the row so the client can pick an icon."""

    id: uuid.UUID
    kind: str
    title: str
    description: str
    actor_name: str | None
    occurred_at: datetime


class AdminResponseSummary(BaseModel):
    """One row in the admin detail's "all responses" table.

    Unlike the patient-facing DTO, this version includes the
    pharmacy identity on BOTH YES and NO responses — admins
    observe, they don't enforce privacy boundaries. The
    ``response_at`` mirrors the row's ``created_at``."""

    id: uuid.UUID
    response_status: Literal["YES", "NO"]
    pharmacy_name: str | None
    pharmacy_id: uuid.UUID
    pharmacist_name: str | None
    response_at: datetime


class AdminRequestDetail(BaseModel):
    """Full read-only view of a single request for the operations
    dashboard's detail page.

    Includes the AI compliance report (when present), the timeline
    (audit-log rows), every response (yes + no, with pharmacy
    identity), and a denormalised count of how many pharmacies the
    request was fanned out to. Privacy boundary: admins see
    everything; the schema mirrors the existing admin user-detail
    contract so no new field is admin-only-surprising."""

    id: uuid.UUID
    patient_id: uuid.UUID
    patient_name: str | None
    patient_phone: str | None
    status: str
    request_type: Literal["prescription", "medication"]
    prescription_mode: str | None
    with_chifa: bool
    wilaya_codes: list[str] = []
    description: str | None
    image_path: str
    expires_at: datetime
    extension_count: int
    fulfillment_cycles: int
    fulfilled_at: datetime | None
    accepted_response_id: uuid.UUID | None
    fulfilled_by_response_id: uuid.UUID | None
    created_at: datetime

    # Compliance
    compliance_status: str | None
    compliance_provider: str | None
    compliance_checked_at: datetime | None
    compliance_report: dict | None
    compliance_review_expires_at: datetime | None

    # Manual review
    manual_review_expires_at: datetime | None
    manual_review_locked_by: uuid.UUID | None
    manual_review_lock_expires_at: datetime | None

    # Aggregations
    response_count: int
    yes_responses: int
    no_responses: int
    fanned_out_to_count: int

    # Related rows
    responses: list[AdminResponseSummary]
    timeline: list[AdminTimelineEntry]


# --- Admin delete-impact + delete-response ---------------------------------


class RequestDeleteImpactRead(BaseModel):
    """Preflight impact summary before an admin deletes a medication request.

    Returned by ``GET /admin/operations/requests/{id}/delete-impact`` so the
    admin can see what will be removed before confirming.
    """

    request_id: uuid.UUID
    status: str
    request_type: Literal["prescription", "medication"]
    expires_at: datetime
    response_count: int
    file_to_delete: str | None


class RequestDeleteResponse(BaseModel):
    """Confirmation after an admin hard-deletes a request.

    Counts mirror the pre-delete impact so the admin can reconcile.
    """

    message: str
    request_id: uuid.UUID
    deleted: "RequestDeletedCounts"


class RequestDeletedCounts(BaseModel):
    response_count: int
    file_deleted: bool


# --- Filters --------------------------------------------------------------


class AdminRequestFilters(BaseModel):
    """Typed filter envelope for the admin "every request" list.

    Kept as a Pydantic model for documentation + future use; the
    router still accepts individual query parameters for backward
    compatibility with the OpenAPI contract."""

    request_type: Literal["prescription", "medication"] | None = None
    statuses: list[str] | None = None
    pharmacy_id: uuid.UUID | None = None
    date_from: datetime | None = None
    date_to: datetime | None = None
    search: str | None = None
    sort: Literal["created_at_desc", "created_at_asc", "status_asc"] = "created_at_desc"
    limit: int = Field(50, ge=1, le=200)
    offset: int = Field(0, ge=0)


class OperationsEventFilters(BaseModel):
    """Filter envelope for the Live Operations Feed historical page."""

    kinds: list[AdminEventKind] | None = None
    request_type: Literal["prescription", "medication"] | None = None
    pharmacy_id: uuid.UUID | None = None
    date_from: datetime | None = None
    date_to: datetime | None = None
    ai_only: bool = False
    compliance_only: bool = False
    cursor: str | None = None
    limit: int = Field(50, ge=1, le=200)


# --- Date window shared shape --------------------------------------------


class OperationsDateWindow(BaseModel):
    """Shared date-window shape for dashboard / event filters.

    A null ``date_from`` is interpreted as "all time" by the
    service. ``date_to`` is inclusive (added to the SQL with
    ``<=``). The frontend always sends both values explicitly."""

    date_from: datetime
    date_to: datetime
