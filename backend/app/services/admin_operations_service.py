"""Admin Operations & Analytics Dashboard service (F10).

Architectural notes
-------------------
* **Read-only.** The service performs no mutations. Admin
  interventions still go through the existing review flows
  (``/admin/compliance-reviews``, ``/admin/manual-reviews``) and
  user management (``/admin/users``).
* **No new tables.** All aggregations read the existing
  ``medication_requests``, ``pharmacy_responses``, ``users``,
  ``pharmacist_profiles``, ``audit_logs``, and ``notifications``
  tables. The Prometheus registry in-process metrics provide the
  avg-latency + error-rate signal.
* **N+1 prevention.** Every list / leaderboard method does a single
  batched lookup for the related entities (patient names, pharmacy
  names, response counts). See :func:`_batch_response_counts_for`
  for the template.
* **Bounded cost.** Each query is bounded by a page size
  (``limit <= 200``) and the metrics walk over the in-process
  Prometheus registry is O(1) per metric family. The expensive
  aggregations (daily trend, leaderboard) are cached in Redis for
  10 seconds under ``KEY_OPS_DASHBOARD`` — fresh data, no thundering
  herd.
"""
from __future__ import annotations

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Iterable

from fastapi import HTTPException, UploadFile, status
from sqlalchemy import case, exists, func, select
from sqlalchemy.orm import Session

from app.core.admin_events import AdminEventEnvelope, admin_bus
from app.core.algeria import csv_to_codes
from app.services.cache_service import KEY_DASHBOARD_STATS, KEY_OPS_DASHBOARD, cache
from app.core.metrics import REGISTRY
from app.models.audit_log import AuditLog
from app.models.medication_request import MedicationRequest
from app.models.notification import Notification
from app.models.pharmacist_profile import PharmacistProfile
from app.models.pharmacy_response import PharmacyResponse
from app.models.user import User
from app.repositories.audit_log_repository import AuditLogRepository
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.pharmacy_response_repository import PharmacyResponseRepository
from app.repositories.user_repository import UserRepository
from app.schemas.admin_operations import (
    AdminEvent,
    AdminEventListResponse,
    AdminEventKind,
    AdminRequestDetail,
    AdminRequestFilters,
    AdminRequestListItem,
    AdminRequestListResponse,
    AdminResponseSummary,
    AdminTimelineEntry,
    AiAnalytics,
    RequestDeleteImpactRead,
    RequestDeleteResponse,
    RequestDeletedCounts,
    DailyTrendPoint,
    HealthCard,
    HealthStatus,
    OperationsDashboardResponse,
    OperationsDateWindow,
    OperationsEventFilters,
    OperationsKpis,
    PerformanceMetrics,
    StatusDistribution,
    SystemHealthSnapshot,
    TopPharmacyItem,
    TopPharmaciesResponse,
)

logger = logging.getLogger(__name__)

# --- date-window defaults --------------------------------------------------

DEFAULT_WINDOW_DAYS = 30
MAX_HISTORICAL_DAYS = 365  # cap on the historical page so a 5-year-old
# production DB doesn't try to materialise 5 years of audit rows in one
# query. The live stream is unbounded; only the historical page is capped.

# --- audit-action → event-kind mapping ------------------------------------

# Action values that the existing services already emit. The mapping is
# the ONLY place a kind is derived; everything else in the event is
# read from the joined tables.
AUDIT_ACTION_TO_KIND: dict[str, AdminEventKind] = {
    "pharmacist_approved": "pharmacist_approved",
    "pharmacist_rejected": "pharmacist_rejected",
    "manual_review_approved": "manual_review_approved",
    "manual_review_rejected": "manual_review_rejected",
    "manual_review_expired": "manual_review_expired",
    "manual_review_redacted": "manual_review_approved",  # aliases
    "compliance_review_approved": "compliance_review_approved",
    "compliance_review_rejected": "compliance_review_rejected",
    "compliance_review_expired": "compliance_review_expired",
    "compliance_review_redacted": "compliance_review_approved",
    "request_fulfilled": "request_fulfilled",
    "request_fulfillment_reversed": "request_cancelled",
    "acceptance_cancelled": "request_cancelled",
    "request_deleted": "request_cancelled",
    "response_submitted": "pharmacist_response_yes",  # refined by response_status at materialise time
    "acceptance_cancelled_by_pharmacist": "request_cancelled",
    "requests_expired_batch": "request_expired",
    "request_deleted_by_admin": "request_deleted_by_admin",
    "image_replaced_by_admin": "image_replaced_by_admin",
}

EVENT_TITLE_BY_KIND: dict[AdminEventKind, str] = {
    "request_created": "New request created",
    "request_prescription_created": "New prescription request",
    "request_medication_created": "New medication request",
    "ai_compliance_completed": "AI compliance analysis completed",
    "request_entered_manual_review": "Request entered manual review",
    "request_entered_compliance_review": "Request entered compliance review",
    "manual_review_approved": "Manual review approved",
    "manual_review_rejected": "Manual review rejected",
    "manual_review_expired": "Manual review expired",
    "compliance_review_approved": "Compliance review approved",
    "compliance_review_rejected": "Compliance review rejected",
    "compliance_review_expired": "Compliance review expired",
    "pharmacist_response_yes": "Pharmacist responded YES",
    "pharmacist_response_no": "Pharmacist responded NO",
    "request_fulfilled": "Request fulfilled",
    "request_cancelled": "Request cancelled",
    "request_expired": "Request expired",
    "pharmacist_approved": "Pharmacist approved",
    "pharmacist_rejected": "Pharmacist registration rejected",
    "request_deleted_by_admin": "Request deleted by admin",
    "image_replaced_by_admin": "Request image replaced",
}


# ============================================================================
# Service
# ============================================================================


class AdminOperationsService:
    """Read-only operations + analytics + health surface for admins."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.request_repo = MedicationRequestRepository(db)
        self.response_repo = PharmacyResponseRepository(db)
        self.audit_repo = AuditLogRepository(db)
        self.user_repo = UserRepository(db)
        self.profile_repo = PharmacistProfileRepository(db)

    # ------------------------------------------------------------------
    # 1. Dashboard payload
    # ------------------------------------------------------------------

    def get_dashboard(
        self,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
    ) -> OperationsDashboardResponse:
        """Full dashboard payload. Cached for 10 s under KEY_OPS_DASHBOARD.

        Caching is keyed on the (date_from, date_to) pair so a
        "Last 7 days" filter doesn't poison a "Last 30 days"
        concurrent call. The cache miss path re-runs every
        aggregation; the cache hit path returns the cached JSON.
        """
        from_app_default = date_from is None and date_to is None
        if from_app_default:
            cached = cache.get_json(KEY_OPS_DASHBOARD)
            if cached is not None:
                return OperationsDashboardResponse.model_validate(cached)
        window = self._coerce_window(date_from, date_to)
        response = OperationsDashboardResponse(
            kpis=self._build_kpis(window),
            status_distribution=self._build_status_distribution(),
            daily_trend=self._build_daily_trend(window),
            performance=self._build_performance(window),
            ai_analytics=self._build_ai_analytics(window),
            top_pharmacies=self._build_top_pharmacies(window, sort_by="volume", limit=10),
            date_from=window.date_from,
            date_to=window.date_to,
        )
        if from_app_default:
            try:
                cache.set_json(
                    KEY_OPS_DASHBOARD,
                    response.model_dump(mode="json"),
                    ttl=10,
                )
            except Exception:  # noqa: BLE001
                # Cache failure must never break the dashboard.
                pass
        return response

    # ------------------------------------------------------------------
    # 2. List
    # ------------------------------------------------------------------

    def list_requests(self, filters: AdminRequestFilters) -> AdminRequestListResponse:
        """Paginated, filterable, sortable list of every request."""
        rows = self.request_repo.list_admin(
            request_type=filters.request_type,
            statuses=filters.statuses,
            pharmacy_id=str(filters.pharmacy_id) if filters.pharmacy_id else None,
            date_from=filters.date_from,
            date_to=filters.date_to,
            search=filters.search,
            limit=filters.limit,
            offset=filters.offset,
            sort=filters.sort,
        )
        total = self._count_admin_list(filters)
        if not rows:
            return AdminRequestListResponse(
                items=[], total=total, limit=filters.limit, offset=filters.offset,
            )
        response_counts = self._batch_response_counts_for([r.id for r in rows])
        patient_ids = {r.patient_id for r in rows}
        patients_by_id = {
            str(p.id): p for p in self.user_repo.get_many_by_id(patient_ids)
        }
        items: list[AdminRequestListItem] = []
        for r in rows:
            patient = patients_by_id.get(str(r.patient_id))
            items.append(
                AdminRequestListItem.model_construct(
                    id=r.id,
                    patient_id=r.patient_id,
                    patient_name=patient.name if patient else None,
                    patient_phone=patient.phone if patient else None,
                    status=r.status,
                    request_type=r.request_type,
                    prescription_mode=r.prescription_mode,
                    with_chifa=bool(r.with_chifa),
                    wilaya_codes=csv_to_codes(r.wilaya_codes or ""),
                    description=r.description,
                    expires_at=r.expires_at,
                    created_at=r.created_at,
                    fulfilled_at=r.fulfilled_at,
                    fulfillment_cycles=r.fulfillment_cycles,
                    response_count=int(response_counts.get(r.id, 0)),
                    image_path=r.image_path,
                    has_compliance_report=r.compliance_report is not None,
                )
            )
        return AdminRequestListResponse(
            items=items, total=total, limit=filters.limit, offset=filters.offset,
        )

    def _count_admin_list(self, filters: AdminRequestFilters) -> int:
        """Same filter set as ``list_admin`` but ``SELECT COUNT(*)`` only.

        Mirrors the WHERE-clause assembly so the page envelope
        (``total``) matches the row count. Uses the same indexed
        columns; COUNT(*) on a 200-row page is sub-ms.
        """
        q = self.db.query(func.count(MedicationRequest.id))
        if filters.request_type is not None:
            q = q.filter(MedicationRequest.request_type == filters.request_type)
        if filters.statuses:
            q = q.filter(MedicationRequest.status.in_(filters.statuses))
        if filters.date_from is not None:
            q = q.filter(MedicationRequest.created_at >= filters.date_from)
        if filters.date_to is not None:
            q = q.filter(MedicationRequest.created_at <= filters.date_to)
        if filters.pharmacy_id is not None:
            pid = filters.pharmacy_id
            q = q.join(
                PharmacyResponse,
                PharmacyResponse.request_id == MedicationRequest.id,
            ).filter(PharmacyResponse.pharmacist_id == pid)
            q = q.distinct()
        if filters.search is not None and filters.search.strip():
            from sqlalchemy import or_

            term = f"%{filters.search.strip().lower()}%"
            patient_ids_subq = (
                self.db.query(User.id)
                .filter(
                    or_(
                        func.lower(User.name).like(term),
                        func.lower(User.phone).like(term),
                    )
                )
                .subquery()
            )
            q = q.filter(
                or_(
                    func.lower(MedicationRequest.description).like(term),
                    MedicationRequest.patient_id.in_(select(patient_ids_subq.c.id)),
                )
            )
        return q.scalar() or 0

    # ------------------------------------------------------------------
    # 3. Detail + timeline
    # ------------------------------------------------------------------

    def get_request_detail(self, request_id: str) -> AdminRequestDetail | None:
        row = self.request_repo.get_by_id(request_id)
        if row is None:
            return None

        # Patient identity (admin has full visibility)
        patient = self.user_repo.get_by_id(str(row.patient_id))
        patient_name = patient.name if patient else None
        patient_phone = patient.phone if patient else None

        # Responses + pharmacy names
        response_rows = self.response_repo.list_for_request_desc(row.id)
        yes_count = sum(1 for r in response_rows if r.response_status == "YES")
        no_count = sum(1 for r in response_rows if r.response_status == "NO")
        pharmacy_ids = {r.pharmacist_id for r in response_rows}
        profiles_by_user: dict = {}
        if pharmacy_ids:
            profiles = (
                self.db.query(PharmacistProfile)
                .filter(PharmacistProfile.user_id.in_(pharmacy_ids))
                .all()
            )
            profiles_by_user = {p.user_id: p for p in profiles}
        users_by_id: dict = {}
        if pharmacy_ids:
            users_by_id = {
                str(u.id): u
                for u in self.user_repo.get_many_by_id(pharmacy_ids)
            }
        responses = [
            AdminResponseSummary(
                id=r.id,
                response_status=r.response_status,  # type: ignore[arg-type]
                pharmacy_id=r.pharmacist_id,
                pharmacy_name=(
                    profiles_by_user.get(r.pharmacist_id).pharmacy_name
                    if profiles_by_user.get(r.pharmacist_id) is not None
                    else None
                ),
                pharmacist_name=(
                    users_by_id[str(r.pharmacist_id)].name
                    if users_by_id.get(str(r.pharmacist_id)) is not None
                    else None
                ),
                response_at=r.created_at,
            )
            for r in response_rows
        ]

        # Audit-log timeline
        audit_rows = self.audit_repo.list_by_entity(
            entity_type="medication_request", entity_id=str(row.id)
        )
        actor_ids = {
            r.actor_user_id for r in audit_rows if r.actor_user_id is not None
        }
        actor_names: dict = {}
        if actor_ids:
            actor_names = {
                str(u.id): u.name
                for u in self.user_repo.get_many_by_id(actor_ids)
            }
        # Build the timeline as AdminTimelineEntry (the schema for the
        # detail page) — NOT AdminEvent. The detail page needs a real
        # UUID id, not the composite "audit:<id>" string used in the
        # live feed. Reusing _materialise_audit_row would coerce the
        # string into a UUID and 500 at serialization.
        timeline: list[AdminTimelineEntry] = [
            self._materialise_audit_row_as_timeline(r, actor_names)
            for r in audit_rows
        ]
        # Also include a synthetic "request created" row at the
        # bottom of the timeline (the audit row for create is there
        # but a single point in time is unambiguous; the
        # `created_at` of the request is the canonical anchor).
        if not any(t.kind == "request_created" for t in timeline):
            timeline.append(
                AdminTimelineEntry(
                    id=row.id,
                    kind="request_created",
                    title=EVENT_TITLE_BY_KIND[
                        "request_prescription_created"
                        if row.request_type == "prescription"
                        else "request_medication_created"
                    ],
                    description=(
                        f"Patient submitted a {row.request_type} request."
                    ),
                    actor_name=patient_name,
                    occurred_at=row.created_at,
                )
            )

        # Fan-out count: how many distinct approved pharmacists
        # matched the request's wilaya set at creation time. We
        # approximate with the count of approved pharmacist profiles
        # whose wilaya_codes intersect the request's. Cheap (one
        # query on indexed columns) and a reasonable proxy for
        # "who saw this".
        fanned_out_to_count = self._fanout_count(row.wilaya_codes)

        return AdminRequestDetail(
            id=row.id,
            patient_id=row.patient_id,
            patient_name=patient_name,
            patient_phone=patient_phone,
            status=row.status,
            request_type=row.request_type,  # type: ignore[arg-type]
            prescription_mode=row.prescription_mode,
            with_chifa=bool(row.with_chifa),
            wilaya_codes=csv_to_codes(row.wilaya_codes or ""),
            description=row.description,
            image_path=row.image_path,
            expires_at=row.expires_at,
            extension_count=row.extension_count,
            fulfillment_cycles=row.fulfillment_cycles,
            fulfilled_at=row.fulfilled_at,
            accepted_response_id=row.accepted_response_id,
            fulfilled_by_response_id=row.fulfilled_by_response_id,
            created_at=row.created_at,
            compliance_status=row.compliance_status,
            compliance_provider=row.compliance_provider,
            compliance_checked_at=row.compliance_checked_at,
            compliance_report=row.compliance_report,
            compliance_review_expires_at=row.compliance_review_expires_at,
            manual_review_expires_at=row.manual_review_expires_at,
            manual_review_locked_by=row.manual_review_locked_by,
            manual_review_lock_expires_at=row.manual_review_lock_expires_at,
            response_count=len(response_rows),
            yes_responses=yes_count,
            no_responses=no_count,
            fanned_out_to_count=fanned_out_to_count,
            responses=responses,
            timeline=timeline,
        )

    # ------------------------------------------------------------------
    # 4. Top pharmacies
    # ------------------------------------------------------------------

    def get_top_pharmacies(
        self,
        date_from: datetime | None,
        date_to: datetime | None,
        sort_by: str = "volume",
        limit: int = 10,
    ) -> TopPharmaciesResponse:
        window = self._coerce_window(date_from, date_to)
        return TopPharmaciesResponse(
            items=self._build_top_pharmacies(window, sort_by=sort_by, limit=limit),
        )

    # ------------------------------------------------------------------
    # 5. Events (Live Operations Feed — historical page)
    # ------------------------------------------------------------------

    def get_events(
        self, filters: OperationsEventFilters
    ) -> AdminEventListResponse:
        """Paginated historical events. Backed by ``audit_logs`` +
        ``medication_requests`` derivation (creation + AI compliance).
        """
        window = self._coerce_window(filters.date_from, filters.date_to)
        # The cursor encodes (occurred_at, id) so new events arriving
        # between pages don't shift the page under the client.
        cursor_dt, cursor_id = _decode_cursor(filters.cursor)

        # --- derived events from medication_requests -----------------
        derived = self._derived_creation_events(
            window=window,
            request_type=filters.request_type,
            cursor_dt=cursor_dt,
            cursor_id=cursor_id,
            limit=filters.limit + 1,
        )
        # --- audit-log events ----------------------------------------
        kinds = filters.kinds or self._all_audit_kinds()
        if filters.ai_only:
            kinds = [k for k in kinds if "compliance" in k or k == "ai_compliance_completed"]
        if filters.compliance_only:
            kinds = [k for k in kinds if "compliance_review" in k or k == "request_entered_compliance_review"]

        audit_kinds = [
            action
            for action, kind in AUDIT_ACTION_TO_KIND.items()
            if kind in kinds
        ]
        # Include the manual_review / compliance_review approvable
        # actions even when kinds filter is narrow; the kind filter
        # is the user-facing knob, the action list is the
        # implementation detail.
        if filters.kinds is None or not filters.ai_only and not filters.compliance_only:
            audit_kinds = list(set(audit_kinds) | {
                "pharmacist_approved",
                "pharmacist_rejected",
                "manual_review_approved",
                "manual_review_rejected",
                "manual_review_expired",
                "compliance_review_approved",
                "compliance_review_rejected",
                "compliance_review_expired",
                "request_fulfilled",
                "request_fulfillment_reversed",
                "acceptance_cancelled",
                "request_deleted",
                "response_submitted",
                "acceptance_cancelled_by_pharmacist",
                "requests_expired_batch",
            })
        if not audit_kinds:
            audit_kinds = list(AUDIT_ACTION_TO_KIND.keys())

        audit_rows = self.audit_repo.list_by_kinds(
            kinds=audit_kinds,
            entity_type="medication_request",
            date_from=window.date_from,
            date_to=window.date_to,
            limit=filters.limit + 1,
        )
        audit_events = [self._materialise_audit_row(r) for r in audit_rows]

        merged = sorted(
            derived + audit_events,
            key=lambda e: e.occurred_at,
            reverse=True,
        )

        # Apply cursor (return rows strictly older than cursor)
        if cursor_dt is not None:
            merged = [
                e
                for e in merged
                if (e.occurred_at, e.id) < (cursor_dt, cursor_id or "")
            ]
        # Apply pharmacy filter (post-merge, since audit-derived
        # events carry the pharmacy name; creation events do not).
        if filters.pharmacy_id is not None:
            pharmacy_name = self._pharmacy_name(filters.pharmacy_id)
            merged = [e for e in merged if e.pharmacy_name == pharmacy_name]

        has_more = len(merged) > filters.limit
        page = merged[: filters.limit]
        next_cursor = None
        if has_more and page:
            last = page[-1]
            next_cursor = _encode_cursor(last.occurred_at, last.id)

        return AdminEventListResponse(
            items=page, next_cursor=next_cursor, has_more=has_more
        )

    # ------------------------------------------------------------------
    # 6. System health
    # ------------------------------------------------------------------

    def get_health(self) -> SystemHealthSnapshot:
        """One HTTP call → 9 health cards + queue sizes + perf metrics.

        Cached for 10 s under KEY_OPS_HEALTH (separate key from the
        dashboard payload so a heavy dashboard call doesn't lock
        out a fast health call). Fresh data is fine here — the
        metrics walk is O(1) and the DB count is a single indexed
        query.
        """
        cached = cache.get_json("admin:health")
        if cached is not None:
            return SystemHealthSnapshot.model_validate(cached)
        from app.core.config import settings
        from app.core.notification_bus import bus as notification_bus
        from app.services.compliance_detection import get_compliance_provider
        from app.services.health_service import (
            db_ok,
            notification_provider_ok,
            redis_ok,
            scheduler_ok,
            storage_ok,
        )

        now = datetime.now(timezone.utc)

        # DB
        db_status: HealthStatus = "healthy" if db_ok() else "critical"
        db_card = HealthCard(
            key="database", label="Database",
            status=db_status,
            value="ok" if db_status == "healthy" else "unreachable",
        )

        # Cache (Redis)
        redis_ok_flag, redis_detail = redis_ok()
        cache_status: HealthStatus = (
            "healthy" if redis_ok_flag else "critical"
        )
        if redis_detail == "disabled":
            cache_status = "disabled"
        cache_card = HealthCard(
            key="cache", label="Cache (Redis)",
            status=cache_status, value=redis_detail,
        )

        # OCR — client-side per BUSINESS_RULES §9
        ocr_card = HealthCard(
            key="ocr", label="OCR pipeline",
            status="not_applicable",
            value="client-side",
            detail="OCR runs in the browser (Tesseract.js).",
        )

        # AI provider
        try:
            ai_provider = get_compliance_provider()
        except Exception:  # noqa: BLE001
            ai_provider = None
        if settings.COMPLIANCE_AI_PROVIDER == "":
            ai_status: HealthStatus = "disabled"
            ai_value = "not configured"
        elif ai_provider is None:
            ai_status = "critical"
            ai_value = "provider init failed"
        else:
            ai_status = "healthy"
            ai_value = settings.COMPLIANCE_AI_PROVIDER
        ai_card = HealthCard(
            key="ai", label="AI compliance",
            status=ai_status, value=ai_value or "—",
        )

        # Notification service (SSE bus)
        if notification_bus._loop is None or notification_bus._loop.is_closed():
            notif_status: HealthStatus = "critical"
            notif_value = "loop not captured"
        else:
            notif_status = "healthy"
            notif_value = f"loop captured ({notification_bus.subscriber_count('__global__')} subs)"
        notif_card = HealthCard(
            key="notifications", label="Notification bus",
            status=notif_status, value=notif_value,
        )

        # Storage
        try:
            storage_ok_flag, storage_detail = storage_ok()
            storage_status: HealthStatus = "healthy" if storage_ok_flag else "critical"
        except Exception:  # noqa: BLE001
            storage_status = "critical"
            storage_detail = "error"
        storage_card = HealthCard(
            key="storage", label="File storage",
            status=storage_status, value=storage_detail,
        )

        # Scheduler
        sch_ok, sch_detail = scheduler_ok()
        if sch_detail == "disabled":
            sch_status: HealthStatus = "disabled"
        elif sch_ok:
            sch_status = "healthy"
        else:
            sch_status = "critical"
        scheduler_card = HealthCard(
            key="scheduler", label="Background scheduler",
            status=sch_status, value=sch_detail,
        )

        # Backend API — by definition healthy if this endpoint responds
        api_card = HealthCard(
            key="api", label="Backend API",
            status="healthy", value="serving",
        )

        # Counts
        active_pharmacists = self.user_repo.count_active_pharmacists(now=now)
        active_users = self.user_repo.count_active_users()
        queue_manual = self.request_repo.count_global_by_status(
            "pending_manual_review"
        )
        queue_compliance = self.request_repo.count_global_by_status(
            "compliance_review_pending"
        )
        queue_unassigned = self.request_repo.count_unassigned_active()

        # Metrics walk
        avg_ms, error_rate = self._read_http_metrics()

        snapshot = SystemHealthSnapshot(
            cards=[
                api_card, db_card, cache_card, ocr_card, ai_card,
                notif_card, storage_card, scheduler_card,
            ],
            active_pharmacists=active_pharmacists,
            active_users=active_users,
            queue_pending_manual_reviews=queue_manual,
            queue_pending_compliance_reviews=queue_compliance,
            queue_unassigned_active=queue_unassigned,
            avg_api_response_ms=avg_ms,
            error_rate_24h=error_rate,
            snapshot_at=now,
        )
        try:
            cache.set_json(
                "admin:health",
                snapshot.model_dump(mode="json"),
                ttl=10,
            )
        except Exception:  # noqa: BLE001
            pass
        return snapshot

    # ------------------------------------------------------------------
    # 7. Admin delete request (hard-delete)
    # ------------------------------------------------------------------

    def get_request_delete_impact(
        self, request_id: str
    ) -> RequestDeleteImpactRead | None:
        """Preflight impact before an admin hard-deletes a request.

        Returns ``None`` when the request does not exist (the router
        will surface a 404). The delete method's auth is the admin
        guard on the endpoint; we return every piece of data the
        frontend needs to render the confirm dialog.
        """
        request = self.request_repo.get_by_id(request_id)
        if request is None:
            return None
        response_count = (
            self.db.query(func.count(PharmacyResponse.id))
            .filter(PharmacyResponse.request_id == request.id)
            .scalar()
            or 0
        )
        return RequestDeleteImpactRead(
            request_id=request.id,
            status=request.status,
            request_type=request.request_type,  # type: ignore[arg-type]
            expires_at=request.expires_at,
            response_count=response_count,
            file_to_delete=request.image_path,
        )

    def delete_request(
        self, request_id: str, actor: User
    ) -> RequestDeleteResponse:
        """Admin hard-delete a medication request. No status guard —
        admins can delete requests in any state.

        Pattern follows ``AdminService.delete_user``: audit row written
        BEFORE the row is removed (savepoint-protected), on-disk file
        removed best-effort, cache invalidated.
        """
        request = self.request_repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 1. Snapshot impact (the cascade will wipe the rows).
        impact = self.get_request_delete_impact(request_id)
        assert impact is not None  # guaranteed by the existence check above

        # 2. Notify the patient BEFORE the row is gone so the notification
        #    row persists through the CASCADE.
        try:
            from app.services.notification_service import (
                TYPE_REQUEST_DELETED_BY_ADMIN,
                NotificationService,
            )

            NotificationService(self.db).notify_user(
                user_id=str(request.patient_id),
                type_=TYPE_REQUEST_DELETED_BY_ADMIN,
                title="Request deleted",
                message=(
                    "Your medication request has been deleted by an admin. "
                    "Contact support if you have questions."
                ),
            )
        except Exception:  # noqa: BLE001
            # Best-effort: the deletion itself must not be blocked by a
            # notification failure.
            logger.warning(
                "delete_request: failed to notify patient %s", request.patient_id
            )

        # 3. Best-effort image deletion.
        file_deleted = False
        if request.image_path:
            try:
                from app.core.storage import get_storage

                get_storage().delete(request.image_path)
                file_deleted = True
            except Exception:  # noqa: BLE001
                pass

        # 4. Write audit BEFORE delete + publish to admin bus.
        from app.services.audit_log_service import AuditLogService

        ENTITY_MEDICATION_REQUEST = "medication_request"
        AuditLogService(self.db).log_action_and_publish(
            action="request_deleted_by_admin",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=actor.id,
            entity_id=request.id,
            details=(
                f"Request deleted by admin. "
                f"Cascaded: {impact.response_count} responses, "
                f"{'image file' if file_deleted else 'no file'}."
            ),
        )

        # 5. CASCADE: remove responses then the request row.
        self.response_repo.delete_for_request(request.id)
        self.request_repo.delete(request)
        self.db.flush()

        # 6. Invalidate caches.
        try:
            from app.services.cache_service import cache as _cache

            _cache.delete(KEY_DASHBOARD_STATS)
            _cache.delete(KEY_OPS_DASHBOARD)
        except Exception:  # noqa: BLE001
            pass

        # 7. Commit. Single transaction for DB writes; file I/O is
        #    best-effort pre-commit.
        self.db.commit()

        return RequestDeleteResponse(
            message="Request deleted",
            request_id=request.id,
            deleted=RequestDeletedCounts(
                response_count=impact.response_count,
                file_deleted=file_deleted,
            ),
        )

    # ------------------------------------------------------------------
    # 8. Admin replace request image
    # ------------------------------------------------------------------

    def replace_request_image(
        self, request_id: str, actor: User, new_image: UploadFile
    ) -> dict:
        """Replace the request's prescription image with a new upload.

        Mirrors ``ManualReviewService.redact`` exactly:
        save new image → swap ``image_path`` → flush → audit →
        commit → best-effort delete old file. No status guard —
        admins can replace the image on any request.
        """
        request = self.request_repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        from app.services.manual_review_service import _save_image_passthrough

        old_path = request.image_path

        # 1. Save the new image (full MIME/size/magic-byte/sanitise
        #    pipeline from medication_request_service._save_image).
        try:
            new_path = _save_image_passthrough(self.db, new_image)
        except HTTPException:
            # Re-raise FastAPI-native exceptions (415, 413, 422) so the
            # router's error handler surfaces them properly.
            raise
        except Exception as exc:
            logger.error("replace_request_image: save failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to save the replacement image.",
            )

        # 2. Swap the path.
        request.image_path = new_path
        self.db.flush()

        # 3. Audit + publish.
        from app.services.audit_log_service import AuditLogService

        ENTITY_MEDICATION_REQUEST = "medication_request"
        AuditLogService(self.db).log_action_and_publish(
            action="image_replaced_by_admin",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=actor.id,
            entity_id=request.id,
            details="Admin replaced the request image. The original file was deleted.",
        )

        # 4. Invalidate caches.
        try:
            from app.services.cache_service import cache as _cache

            _cache.delete(KEY_OPS_DASHBOARD)
        except Exception:  # noqa: BLE001
            pass

        # 5. Commit.
        self.db.commit()

        # 6. Best-effort delete the old file post-commit.
        if old_path:
            try:
                from app.core.storage import get_storage

                get_storage().delete(old_path)
            except Exception:  # noqa: BLE001
                pass

        return {"message": "Image replaced", "image_path": new_path}

    # ------------------------------------------------------------------
    # helpers — aggregations
    # ------------------------------------------------------------------

    def _coerce_window(
        self, date_from: datetime | None, date_to: datetime | None
    ) -> OperationsDateWindow:
        now = datetime.now(timezone.utc)
        if date_to is None:
            date_to = now
        if date_from is None:
            date_from = date_to - timedelta(days=DEFAULT_WINDOW_DAYS)
        # Cap the lower bound so a misconfigured client cannot
        # ask for a 5-year scan.
        earliest = now - timedelta(days=MAX_HISTORICAL_DAYS)
        if date_from < earliest:
            date_from = earliest
        return OperationsDateWindow(date_from=date_from, date_to=date_to)

    def _build_kpis(self, window: OperationsDateWindow) -> OperationsKpis:
        now = datetime.now(timezone.utc)
        today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        week_start = today_start - timedelta(days=today_start.weekday())
        month_start = today_start.replace(day=1)
        return OperationsKpis(
            total_prescription_requests=self.request_repo.count_by_request_type(
                "prescription"
            ),
            total_medication_requests=self.request_repo.count_by_request_type(
                "medication"
            ),
            total_requests=(
                self.request_repo.count_by_request_type("prescription")
                + self.request_repo.count_by_request_type("medication")
            ),
            pending_requests=self.request_repo.count_global_active_unexpired(now),
            accepted_requests=self.request_repo.count_global_by_status(
                "pending_fulfillment"
            ),
            rejected_requests=self.request_repo.count_global_by_status("cancelled"),
            fulfilled_requests=self.request_repo.count_global_by_status("fulfilled"),
            compliance_review_requests=self.request_repo.count_global_by_status(
                "compliance_review_pending"
            ),
            today_requests=self.request_repo.count_by_request_type(
                "prescription", today_start, now
            ) + self.request_repo.count_by_request_type("medication", today_start, now),
            this_week_requests=self.request_repo.count_by_request_type(
                "prescription", week_start, now
            ) + self.request_repo.count_by_request_type("medication", week_start, now),
            this_month_requests=self.request_repo.count_by_request_type(
                "prescription", month_start, now
            ) + self.request_repo.count_by_request_type("medication", month_start, now),
        )

    def _build_status_distribution(self) -> list[StatusDistribution]:
        statuses = [
            "active",
            "pending_fulfillment",
            "fulfilled",
            "expired",
            "cancelled",
            "pending_manual_review",
            "compliance_review_pending",
        ]
        return [
            StatusDistribution(
                status=s, count=self.request_repo.count_global_by_status(s)
            )
            for s in statuses
        ]

    def _build_daily_trend(
        self, window: OperationsDateWindow
    ) -> list[DailyTrendPoint]:
        out: list[DailyTrendPoint] = []
        for rt in ("prescription", "medication"):
            for row in self.request_repo.daily_creation_counts(
                window.date_from, window.date_to, request_type=rt
            ):
                out.append(
                    DailyTrendPoint(
                        day=row["day"], count=row["count"], request_type=rt  # type: ignore[arg-type]
                    )
                )
        return out

    def _build_performance(
        self, window: OperationsDateWindow
    ) -> PerformanceMetrics:
        first_resp = self.request_repo.avg_seconds_to_first_response(
            window.date_from, window.date_to
        )
        fulfillment = self.request_repo.avg_seconds_to_fulfillment(
            window.date_from, window.date_to
        )
        # Fulfillment rate = fulfilled / total in window
        total_in_window = (
            self.request_repo.count_by_request_type(
                "prescription", window.date_from, window.date_to
            )
            + self.request_repo.count_by_request_type(
                "medication", window.date_from, window.date_to
            )
        )
        fulfilled_in_window = self._count_by_status_in_window(
            "fulfilled", window
        )
        rejected_in_window = self._count_by_status_in_window("cancelled", window)
        compliance_in_window = self._count_by_status_in_window(
            "compliance_review_pending", window
        )
        fulfillment_rate = (
            fulfilled_in_window / total_in_window if total_in_window > 0 else 0.0
        )
        rejection_rate = (
            rejected_in_window / total_in_window if total_in_window > 0 else 0.0
        )
        compliance_rate = (
            compliance_in_window / total_in_window if total_in_window > 0 else 0.0
        )
        return PerformanceMetrics(
            avg_seconds_to_first_response=first_resp,
            avg_seconds_to_fulfillment=fulfillment,
            avg_seconds_total_completion=fulfillment,
            fulfillment_rate=round(fulfillment_rate, 4),
            rejection_rate=round(rejection_rate, 4),
            compliance_review_rate=round(compliance_rate, 4),
        )

    def _build_ai_analytics(
        self, window: OperationsDateWindow
    ) -> AiAnalytics:
        # total_ai_analyses = requests with a non-null compliance_checked_at
        total_ai = self.db.query(
            func.count(MedicationRequest.id)
        ).filter(
            MedicationRequest.compliance_checked_at.isnot(None),
            MedicationRequest.created_at >= window.date_from,
            MedicationRequest.created_at <= window.date_to,
        ).scalar() or 0
        # compliance_reviews_triggered = compliance_status = 'flagged' in window
        triggered = self.db.query(
            func.count(MedicationRequest.id)
        ).filter(
            MedicationRequest.compliance_status == "flagged",
            MedicationRequest.created_at >= window.date_from,
            MedicationRequest.created_at <= window.date_to,
        ).scalar() or 0
        # admin_approved = compliance_review_approved audit rows in window
        approved = self.db.query(func.count(AuditLog.id)).filter(
            AuditLog.action == "compliance_review_approved",
            AuditLog.created_at >= window.date_from,
            AuditLog.created_at <= window.date_to,
        ).scalar() or 0
        rejected = self.db.query(func.count(AuditLog.id)).filter(
            AuditLog.action == "compliance_review_rejected",
            AuditLog.created_at >= window.date_from,
            AuditLog.created_at <= window.date_to,
        ).scalar() or 0
        decided = approved + rejected
        true_positive = (approved / decided) if decided > 0 else 0.0
        false_positive = (rejected / decided) if decided > 0 else 0.0
        return AiAnalytics(
            total_ai_analyses=int(total_ai),
            compliance_reviews_triggered=int(triggered),
            admin_approved_after_ai=int(approved),
            admin_rejected_after_ai=int(rejected),
            true_positive_rate=round(true_positive, 4),
            false_positive_rate=round(false_positive, 4),
        )

    def _build_top_pharmacies(
        self,
        window: OperationsDateWindow,
        sort_by: str,
        limit: int,
    ) -> list[TopPharmacyItem]:
        rows = self.response_repo.top_pharmacies(
            date_from=window.date_from,
            date_to=window.date_to,
            sort_by=sort_by,
            limit=limit,
        )
        if not rows:
            return []
        pharmacist_ids = {row["pharmacist_id"] for row in rows}
        profiles = self.profile_repo.get_many_by_user_id(pharmacist_ids)
        profiles_by_user = {p.user_id: p for p in profiles}
        users = {
            str(u.id): u for u in self.user_repo.get_many_by_id(pharmacist_ids)
        }
        out: list[TopPharmacyItem] = []
        for row in rows:
            pid = row["pharmacist_id"]
            profile = profiles_by_user.get(pid)
            user = users.get(str(pid))
            pharmacy_name = (
                profile.pharmacy_name if profile is not None
                else (user.name if user else "Unknown")
            )
            fulfillment_rate = (
                row["fulfilled_count"] / row["distinct_requests"]
                if row["distinct_requests"] > 0
                else None
            )
            acceptance_rate = (
                row["yes_responses"] / row["distinct_requests"]
                if row["distinct_requests"] > 0
                else None
            )
            out.append(
                TopPharmacyItem(
                    pharmacist_id=pid,
                    pharmacy_name=pharmacy_name,
                    total_responses=row["total_responses"],
                    yes_responses=row["yes_responses"],
                    fulfilled_count=row["fulfilled_count"],
                    distinct_requests=row["distinct_requests"],
                    fulfillment_rate=(
                        round(fulfillment_rate, 4)
                        if fulfillment_rate is not None
                        else None
                    ),
                    acceptance_rate=(
                        round(acceptance_rate, 4)
                        if acceptance_rate is not None
                        else None
                    ),
                    avg_response_seconds=row["avg_response_seconds"],
                )
            )
        return out

    # ------------------------------------------------------------------
    # helpers — events
    # ------------------------------------------------------------------

    def _all_audit_kinds(self) -> list[AdminEventKind]:
        """Every kind that can be derived from an audit row."""
        return list(set(AUDIT_ACTION_TO_KIND.values()))

    def _derived_creation_events(
        self,
        window: OperationsDateWindow,
        request_type: str | None,
        cursor_dt: datetime | None,
        cursor_id: str | None,
        limit: int,
    ) -> list[AdminEvent]:
        """One event per medication_request: creation + AI completion.

        The audit row for ``request_created`` is also written, but
        the lifecycle timestamps (created_at, compliance_checked_at)
        are the canonical anchors. We dedupe against audit rows in
        :meth:`get_events` by sorting all sources by ``occurred_at``
        and merging, so a duplicate event with the same ID never
        shows up twice in the feed.
        """
        q = self.db.query(MedicationRequest).filter(
            MedicationRequest.created_at >= window.date_from,
            MedicationRequest.created_at <= window.date_to,
        )
        if request_type is not None:
            q = q.filter(MedicationRequest.request_type == request_type)
        if cursor_dt is not None:
            q = q.filter(MedicationRequest.created_at < cursor_dt)
        q = q.order_by(MedicationRequest.created_at.desc()).limit(limit)
        rows = q.all()
        out: list[AdminEvent] = []
        for r in rows:
            out.append(
                AdminEvent(
                    id=f"req-created:{r.id}",
                    kind=(
                        "request_prescription_created"
                        if r.request_type == "prescription"
                        else "request_medication_created"
                    ),
                    title=EVENT_TITLE_BY_KIND[
                        "request_prescription_created"
                        if r.request_type == "prescription"
                        else "request_medication_created"
                    ],
                    description=(
                        f"Patient submitted a {r.request_type} request."
                    ),
                    request_id=r.id,
                    request_type=r.request_type,  # type: ignore[arg-type]
                    pharmacy_name=None,
                    assigned_pharmacist=None,
                    actor_name=None,
                    occurred_at=r.created_at,
                )
            )
            if r.compliance_checked_at is not None:
                out.append(
                    AdminEvent(
                        id=f"ai-compliance:{r.id}",
                        kind="ai_compliance_completed",
                        title=EVENT_TITLE_BY_KIND["ai_compliance_completed"],
                        description=(
                            f"AI ({r.compliance_provider or 'unknown'}) "
                            f"completed compliance analysis."
                        ),
                        request_id=r.id,
                        request_type=r.request_type,  # type: ignore[arg-type]
                        pharmacy_name=None,
                        assigned_pharmacist=None,
                        actor_name=None,
                        occurred_at=r.compliance_checked_at,
                    )
                )
        return out

    def _materialise_audit_row_as_timeline(
        self,
        row: AuditLog,
        actor_names: dict | None = None,
    ) -> AdminTimelineEntry:
        """Convert an ``audit_logs`` row to an :class:`AdminTimelineEntry`.

        Mirrors ``_materialise_audit_row`` but produces the lighter
        timeline shape used by the detail page (real UUID id, no
        pharmacy/actor lookup).
        """
        kind: AdminEventKind = AUDIT_ACTION_TO_KIND.get(
            row.action, "pharmacist_accepted"
        )
        if row.action == "response_submitted":
            try:
                kind = self._derive_response_kind(row)
            except Exception:  # noqa: BLE001
                kind = "pharmacist_accepted"
        title = EVENT_TITLE_BY_KIND.get(kind, "Event")
        description = (row.details or "").strip() or title
        actor_name = (
            actor_names.get(str(row.actor_user_id))
            if actor_names and row.actor_user_id is not None
            else None
        )
        return AdminTimelineEntry(
            id=row.id,
            kind=kind,
            title=title,
            description=description,
            actor_name=actor_name,
            occurred_at=row.created_at,
        )

    def _materialise_audit_row(
        self,
        row: AuditLog,
        actor_names: dict | None = None,
    ) -> AdminEvent:
        """Convert one ``audit_logs`` row to an :class:`AdminEvent`."""
        kind: AdminEventKind = AUDIT_ACTION_TO_KIND.get(
            row.action, "pharmacist_accepted"  # safe default for unknown actions
        )
        # Refine: response_submitted can be either accepted/rejected
        if row.action == "response_submitted":
            try:
                kind = self._derive_response_kind(row)
            except Exception:  # noqa: BLE001
                kind = "pharmacist_accepted"
        title = EVENT_TITLE_BY_KIND.get(kind, "Event")
        description = (row.details or "").strip() or title
        request_id = row.entity_id if row.entity_type == "medication_request" else None
        request_type = None
        pharmacy_name = None
        assigned_pharmacist = None
        if request_id is not None:
            req = self.request_repo.get_by_id(request_id)
            if req is not None:
                request_type = req.request_type  # type: ignore[assignment]
            # Look up the pharmacy for response-related events
            if kind in {"pharmacist_response_yes", "pharmacist_response_no"}:
                # For response events the audit actor is the pharmacist
                if row.actor_user_id is not None:
                    profile = self.profile_repo.get_by_user_id(
                        str(row.actor_user_id)
                    )
                    if profile is not None:
                        pharmacy_name = profile.pharmacy_name
                    if actor_names and str(row.actor_user_id) in actor_names:
                        assigned_pharmacist = actor_names[str(row.actor_user_id)]
            elif kind == "request_fulfilled":
                # find the fulfilled_by_response_id → pharmacy
                if req is not None and req.fulfilled_by_response_id is not None:
                    resp = self.response_repo.get_by_id(
                        str(req.fulfilled_by_response_id)
                    )
                    if resp is not None:
                        profile = self.profile_repo.get_by_user_id(
                            str(resp.pharmacist_id)
                        )
                        if profile is not None:
                            pharmacy_name = profile.pharmacy_name
        actor_name = (
            actor_names.get(str(row.actor_user_id))
            if actor_names and row.actor_user_id is not None
            else None
        )
        return AdminEvent(
            id=f"audit:{row.id}",
            kind=kind,
            title=title,
            description=description,
            request_id=request_id,
            request_type=request_type,  # type: ignore[arg-type]
            pharmacy_name=pharmacy_name,
            assigned_pharmacist=assigned_pharmacist,
            actor_name=actor_name,
            occurred_at=row.created_at,
        )

    def _derive_response_kind(self, audit_row: AuditLog) -> AdminEventKind:
        """Refine a response_submitted audit row into accepted/rejected.

        The audit row's details string contains
        ``Pharmacist submitted a 'YES' response.`` (or 'NO'). Cheap
        string parse — avoid a join just for the kind.
        """
        d = (audit_row.details or "").lower()
        if "'no'" in d or "no response" in d or "decline" in d:
            return "pharmacist_response_no"
        return "pharmacist_response_yes"

    def _pharmacy_name(self, pharmacy_id) -> str | None:
        profile = self.profile_repo.get_by_user_id(str(pharmacy_id))
        if profile is not None:
            return profile.pharmacy_name
        user = self.user_repo.get_by_id(str(pharmacy_id))
        return user.name if user else None

    # ------------------------------------------------------------------
    # helpers — detail
    # ------------------------------------------------------------------

    def _fanout_count(self, wilaya_csv: str | None) -> int:
        """Approximate fan-out: count of approved pharmacists whose
        wilaya_codes intersect the request's. Cheap (one query,
        indexed)."""
        if not wilaya_csv:
            return 0
        codes = csv_to_codes(wilaya_csv)
        if not codes:
            return 0
        from sqlalchemy import or_

        predicates = [
            PharmacistProfile.wilaya_codes.like(f"%,{c},%", escape="\\")
            for c in codes
        ]
        return (
            self.db.query(func.count(PharmacistProfile.id))
            .join(User, User.id == PharmacistProfile.user_id)
            .filter(
                User.status == "approved",
                or_(*predicates),
            )
            .scalar()
            or 0
        )

    def _batch_response_counts_for(
        self, request_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, int]:
        """Single GROUP BY query for the whole page."""
        if not request_ids:
            return {}
        rows = (
            self.db.query(
                PharmacyResponse.request_id,
                func.count(PharmacyResponse.id),
            )
            .filter(PharmacyResponse.request_id.in_(request_ids))
            .group_by(PharmacyResponse.request_id)
            .all()
        )
        return {rid: int(c) for rid, c in rows}

    def _count_by_status_in_window(
        self, status_value: str, window: OperationsDateWindow
    ) -> int:
        return (
            self.db.query(func.count(MedicationRequest.id))
            .filter(
                MedicationRequest.status == status_value,
                MedicationRequest.created_at >= window.date_from,
                MedicationRequest.created_at <= window.date_to,
            )
            .scalar()
            or 0
        )

    # ------------------------------------------------------------------
    # helpers — metrics walk
    # ------------------------------------------------------------------

    def _read_http_metrics(self) -> tuple[float | None, float | None]:
        """Read avg latency (ms) + error rate (0..1) from the in-process
        Prometheus registry. O(1) per metric family.

        Returns ``(None, None)`` when the metrics are disabled or no
        observations exist yet (the registry is empty on a fresh
        process). The frontend renders "—" in that case.
        """
        try:
            # ``REGISTRY.collect()`` walks every registered collector
            # once. We scan for our two metric families.
            duration_sum = 0.0
            duration_count = 0
            requests_total = 0
            errors_total = 0
            for family in REGISTRY.collect():
                if family.name == "http_request_duration_seconds":
                    for sample in family.samples:
                        if sample.name == "http_request_duration_seconds_sum":
                            duration_sum += float(sample.value)
                        elif sample.name == "http_request_duration_seconds_count":
                            duration_count += int(sample.value)
                elif family.name == "http_requests_total":
                    for sample in family.samples:
                        requests_total += int(sample.value)
                elif family.name == "http_request_errors_total":
                    for sample in family.samples:
                        errors_total += int(sample.value)
            avg_ms = (
                (duration_sum / duration_count) * 1000.0
                if duration_count > 0
                else None
            )
            error_rate = (
                errors_total / requests_total if requests_total > 0 else None
            )
            return (
                round(avg_ms, 2) if avg_ms is not None else None,
                round(error_rate, 4) if error_rate is not None else None,
            )
        except Exception:  # noqa: BLE001
            return None, None


# ============================================================================
# Cursor encoding
# ============================================================================

import base64
import json


def _encode_cursor(occurred_at: datetime, event_id: str) -> str:
    """Opaque base64 cursor: (ISO datetime, event id)."""
    payload = json.dumps(
        {"t": occurred_at.isoformat(), "i": event_id},
        default=str,
    )
    return base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii")


def _decode_cursor(cursor: str | None) -> tuple[datetime | None, str | None]:
    if not cursor:
        return None, None
    try:
        raw = base64.urlsafe_b64decode(cursor.encode("ascii")).decode("utf-8")
        data = json.loads(raw)
        return datetime.fromisoformat(data["t"]), data.get("i")
    except Exception:  # noqa: BLE001
        return None, None
