"""Admin compliance review queue service.

Mirrors :class:`ManualReviewService` exactly in structure and lifecycle:
lock acquire, heartbeat, cancel, redact, approve, reject, scheduler expiry.
The only differences are:

1. Operates on ``status='compliance_review_pending'`` instead of
   ``pending_manual_review``.
2. The detail response includes ``compliance_report`` (the AI indicator map)
   so the admin can see what the AI detected.
3. Reuses the SAME lock columns (``manual_review_locked_by`` /
   ``manual_review_lock_expires_at``) — a request is never in both review
   queues simultaneously, so there's no conflict.
4. Notification copy is the compliance-specific generic message (no mention
   of psychotropic, AI, or controlled medication per the spec).
"""
import logging
import uuid

logger = logging.getLogger(__name__)
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.core.algeria import codes_to_csv, csv_to_codes, has_intersection
from app.core.config import settings
from app.core.storage import get_storage
from app.core.timeutil import to_aware_utc, utcnow
from app.models.medication_request import MedicationRequest
from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.services.audit_log_service import ENTITY_MEDICATION_REQUEST, AuditLogService
from app.services.cache_service import cache, KEY_DASHBOARD_STATS
from app.services.medication_request_service import (
    NEW_REQUEST_MESSAGE,
    NEW_REQUEST_TITLE,
)
from app.services.notification_service import (
    TYPE_COMPLIANCE_REVIEW_APPROVED,
    TYPE_COMPLIANCE_REVIEW_EXPIRED,
    TYPE_COMPLIANCE_REVIEW_REJECTED,
    TYPE_NEW_REQUEST,
    NotificationService,
)

LOCK_TTL_MINUTES = 15


class ComplianceReviewService:
    """Moderation workflow for compliance-flagged prescription requests."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = MedicationRequestRepository(db)
        self.audit = AuditLogService(db)
        self.user_repo = UserRepository(db)
        self.profile_repo = PharmacistProfileRepository(db)

    # --- list ---

    def list_pending(
        self, skip: int = 0, limit: int = 100
    ) -> tuple[list[dict], int]:
        """List ``compliance_review_pending`` requests, oldest first."""
        now = datetime.now(timezone.utc)
        q = (
            self.db.query(MedicationRequest)
            .filter(MedicationRequest.status == "compliance_review_pending")
            .order_by(MedicationRequest.created_at.asc())
        )
        total = q.count()
        rows = q.offset(skip).limit(limit).all()

        patient_ids = {r.patient_id for r in rows}
        patients = {
            str(p.id): p for p in self.user_repo.get_many_by_id(patient_ids)
        }

        items: list[dict] = []
        for r in rows:
            patient = patients.get(str(r.patient_id))
            patient_name = patient.name if patient else "Deleted"
            patient_phone = patient.phone if patient else "—"

            locked_by_name = None
            if r.manual_review_locked_by:
                locker = self.user_repo.get_by_id(str(r.manual_review_locked_by))
                locked_by_name = locker.name if locker else None

            waiting_seconds = max(
                0, int((now - to_aware_utc(r.created_at)).total_seconds())
            )
            expires_at = (
                to_aware_utc(r.compliance_review_expires_at)
                if r.compliance_review_expires_at
                else None
            )
            seconds_remaining = max(
                0,
                int((expires_at - now).total_seconds()) if expires_at else 0,
            )

            items.append(
                {
                    "id": r.id,
                    "patient_name": patient_name,
                    "patient_phone": patient_phone,
                    "submitted_at": r.created_at,
                    "waiting_seconds": waiting_seconds,
                    "expires_at": r.compliance_review_expires_at,
                    "seconds_remaining": seconds_remaining,
                    "compliance_status": r.compliance_status,
                    "compliance_provider": r.compliance_provider,
                    "lock": {
                        "locked_by": r.manual_review_locked_by,
                        "locked_by_name": locked_by_name,
                        "lock_expires_at": r.manual_review_lock_expires_at,
                        "is_current_admin": False,
                    },
                }
            )
        return items, total

    # --- lock management ---

    def _acquire_lock(self, request: MedicationRequest, admin: User) -> dict:
        now = datetime.now(timezone.utc)
        admin_id = uuid.UUID(str(admin.id))

        lock_exp = (
            to_aware_utc(request.manual_review_lock_expires_at)
            if request.manual_review_lock_expires_at
            else None
        )
        if (
            request.manual_review_locked_by
            and str(request.manual_review_locked_by) != str(admin_id)
            and lock_exp
            and lock_exp > now
        ):
            locker = self.user_repo.get_by_id(
                str(request.manual_review_locked_by)
            )
            locked_by_name = locker.name if locker else "Unknown admin"
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail={
                    "message": f"This review is locked by {locked_by_name}.",
                    "locked_by": str(request.manual_review_locked_by),
                    "locked_by_name": locked_by_name,
                    "lock_expires_at": request.manual_review_lock_expires_at.isoformat(),
                },
            )

        lock_expires = now + timedelta(minutes=LOCK_TTL_MINUTES)
        request.manual_review_locked_by = admin_id
        request.manual_review_lock_expires_at = lock_expires
        self.db.flush()

        return {
            "locked_by": admin_id,
            "locked_by_name": admin.name,
            "lock_expires_at": lock_expires,
            "is_current_admin": True,
            "message": "Lock acquired.",
        }

    def get_detail(self, review_id: str, admin: User) -> dict:
        request = self._get_pending_review(review_id)
        lock_status = self._acquire_lock(request, admin)

        now = datetime.now(timezone.utc)
        patient = self.user_repo.get_by_id(str(request.patient_id))
        patient_name = patient.name if patient else "Deleted"
        patient_phone = patient.phone if patient else "—"
        expires_at = (
            to_aware_utc(request.compliance_review_expires_at)
            if request.compliance_review_expires_at
            else None
        )
        seconds_remaining = max(
            0,
            int((expires_at - now).total_seconds()) if expires_at else 0,
        )

        return {
            "id": request.id,
            "patient_name": patient_name,
            "patient_phone": patient_phone,
            "submitted_at": request.created_at,
            "expires_at": request.compliance_review_expires_at,
            "seconds_remaining": seconds_remaining,
            "description": request.description,
            "compliance_report": request.compliance_report,
            "compliance_provider": request.compliance_provider,
            "compliance_checked_at": request.compliance_checked_at,
            "lock": lock_status,
            "image_path": request.image_path,
        }

    def heartbeat(self, review_id: str, admin: User) -> dict:
        request = self._get_pending_review(review_id)
        admin_id = uuid.UUID(str(admin.id))

        if (
            request.manual_review_locked_by is None
            or str(request.manual_review_locked_by) != str(admin_id)
        ):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="You do not hold the lock for this review.",
            )

        lock_expires = datetime.now(timezone.utc) + timedelta(
            minutes=LOCK_TTL_MINUTES
        )
        request.manual_review_lock_expires_at = lock_expires
        self.db.flush()

        return {
            "locked_by": admin_id,
            "locked_by_name": admin.name,
            "lock_expires_at": lock_expires,
            "is_current_admin": True,
            "message": "Lock renewed.",
        }

    def _release_lock(self, request: MedicationRequest) -> None:
        request.manual_review_locked_by = None
        request.manual_review_lock_expires_at = None
        self.db.flush()

    def cancel_review(self, review_id: str, admin: User) -> None:
        request = self._get_pending_review(review_id)
        admin_id = uuid.UUID(str(admin.id))
        if (
            request.manual_review_locked_by
            and str(request.manual_review_locked_by) == str(admin_id)
        ):
            self._release_lock(request)

    # --- actions ---

    def redact(self, review_id: str, admin: User, new_image: UploadFile) -> dict:
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        try:
            new_path = _save_image_passthrough(self.db, new_image)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to save redacted image: {exc}",
            ) from exc

        old_path = request.image_path
        request.image_path = new_path
        self.db.flush()

        self.audit.log_action(
            action="compliance_review_redacted",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details=(
                "Admin replaced the request image with a redacted version. "
                "The original file was deleted."
            ),
        )

        self.db.commit()
        try:
            storage = get_storage()
            storage.delete(old_path)
        except Exception:
            pass

        return {
            "message": "Compliance review image redacted.",
            "request_id": request.id,
            "image_path": new_path,
            "status": request.status,
        }

    def approve(self, review_id: str, admin: User) -> dict:
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        request.status = "active"
        request.compliance_status = "approved"
        request.manual_review_locked_by = None
        request.manual_review_lock_expires_at = None
        request.compliance_review_expires_at = None
        now = datetime.now(timezone.utc)
        request.expires_at = now + timedelta(hours=24)
        self.db.flush()

        self.audit.log_action_and_publish(
            action="compliance_review_approved",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details="Compliance review approved by admin.",
        )

        NotificationService(self.db).notify_user(
            user_id=request.patient_id,
            type_=TYPE_COMPLIANCE_REVIEW_APPROVED,
            title="Request Approved",
            message=(
                "Your prescription request has been processed and "
                "is now visible to pharmacies."
            ),
        )

        self._fan_out_to_matching_pharmacists(request)

        self.db.commit()
        cache.delete(KEY_DASHBOARD_STATS)
        try:
            from app.core.metrics import medication_requests_created_total
            medication_requests_created_total.labels(status="active").inc()
        except Exception:
            pass

        return {
            "message": "Compliance review approved.",
            "request_id": request.id,
            "status": "active",
        }

    def reject(
        self, review_id: str, admin: User, reason: str | None = None
    ) -> None:
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        image_path = request.image_path

        details = "Compliance review rejected by admin."
        if reason:
            details += f" Reason: {reason}"

        patient_id = request.patient_id
        self.audit.log_action_and_publish(
            action="compliance_review_rejected",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details=details,
        )

        NotificationService(self.db).notify_user(
            user_id=patient_id,
            type_=TYPE_COMPLIANCE_REVIEW_REJECTED,
            title="Request Rejected",
            message=(
                f"Your request has been rejected{': ' + reason if reason else '.'} "
                "Please submit a new photo."
            ),
        )

        self.db.delete(request)
        self.db.flush()
        self._safe_delete_file(image_path)

        self.db.commit()
        cache.delete(KEY_DASHBOARD_STATS)

    # --- scheduler ---

    def expire_compliance_reviews(self) -> int:
        """Expire ``compliance_review_pending`` requests past their deadline."""
        now = datetime.now(timezone.utc)
        rows = (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.status == "compliance_review_pending",
                MedicationRequest.compliance_review_expires_at < now,
            )
            .all()
        )
        if not rows:
            return 0

        notifier = NotificationService(self.db)
        expired_count = 0
        for req in rows:
            image_path = req.image_path
            patient_id = req.patient_id

            self.audit.log_action_and_publish(
                action="compliance_review_expired",
                entity_type=ENTITY_MEDICATION_REQUEST,
                actor_user_id=None,
                entity_id=req.id,
                details="Compliance review expired without admin action.",
            )
            notifier.notify_user(
                user_id=patient_id,
                type_=TYPE_COMPLIANCE_REVIEW_EXPIRED,
                title="Review Expired",
                message=(
                    "Your prescription review has expired. "
                    "Please submit a new photo."
                ),
            )

            self.db.delete(req)
            self.db.flush()
            self._safe_delete_file(image_path)
            expired_count += 1

        self.db.commit()
        cache.delete(KEY_DASHBOARD_STATS)
        return expired_count

    # --- helpers ---

    def _get_pending_review(self, review_id: str) -> MedicationRequest:
        try:
            uid = uuid.UUID(str(review_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Review not found.",
            )
        request = (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.id == uid,
                MedicationRequest.status == "compliance_review_pending",
            )
            .first()
        )
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Review not found.",
            )
        return request

    def _check_lock(self, request: MedicationRequest, admin: User) -> None:
        admin_id = uuid.UUID(str(admin.id))
        now = datetime.now(timezone.utc)
        lock_exp = (
            to_aware_utc(request.manual_review_lock_expires_at)
            if request.manual_review_lock_expires_at
            else None
        )

        if (
            request.manual_review_locked_by
            and str(request.manual_review_locked_by) != str(admin_id)
            and lock_exp
            and lock_exp > now
        ):
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="This review is locked by another admin.",
            )

        if (
            not request.manual_review_locked_by
            or str(request.manual_review_locked_by) != str(admin_id)
            or not lock_exp
            or lock_exp <= now
        ):
            raise HTTPException(
                status_code=status.HTTP_423_LOCKED,
                detail="You do not hold the lock for this review. Please open the review detail page first.",
            )

    def _fan_out_to_matching_pharmacists(
        self, request: MedicationRequest
    ) -> None:
        request_wilaya_codes = csv_to_codes(request.wilaya_codes)
        if not request_wilaya_codes:
            return
        notifier = NotificationService(self.db)
        for pharm, profile in self.profile_repo.list_approved_with_profiles():
            pharm_codes = csv_to_codes(profile.wilaya_codes)
            if not has_intersection(request_wilaya_codes, pharm_codes):
                continue
            notifier.notify_user(
                user_id=pharm.id,
                type_=TYPE_NEW_REQUEST,
                title=NEW_REQUEST_TITLE,
                message=NEW_REQUEST_MESSAGE,
            )

    @staticmethod
    def _safe_delete_file(image_path: str | None) -> None:
        """Best-effort delete of a storage file. Logs on failure."""
        if not image_path:
            return
        try:
            get_storage().delete(image_path)
        except Exception as exc:
            logger.warning(
                "_safe_delete_file: failed to delete %s: %s", image_path, exc,
            )


def _save_image_passthrough(_db: Session, image: UploadFile) -> str:
    from app.services.medication_request_service import MedicationRequestService

    svc = MedicationRequestService(_db)
    return svc._save_image(image)
