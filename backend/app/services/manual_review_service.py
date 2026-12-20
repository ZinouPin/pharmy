import logging
import uuid
from datetime import datetime, timedelta, timezone

logger = logging.getLogger(__name__)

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
    ALLOWED_IMAGE_EXTS,
    ALLOWED_IMAGE_TYPES,
    NEW_REQUEST_MESSAGE,
    NEW_REQUEST_TITLE,
    UPLOAD_SUBDIR,
)
from app.services.notification_service import (
    TYPE_MANUAL_REVIEW_APPROVED,
    TYPE_MANUAL_REVIEW_REJECTED,
    TYPE_MANUAL_REVIEW_EXPIRED,
    TYPE_NEW_REQUEST,
    NotificationService,
)

MANUAL_REVIEW_TTL_HOURS = 24
LOCK_TTL_MINUTES = 15


class ManualReviewService:
    """Moderation workflow for manually-cropped medication requests.

    Handles the admin-facing review lifecycle: lock acquisition, image
    serving, approve (no edit), approve with edit, reject, and the
    scheduler's expiration sweep.
    """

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
        """List ``pending_manual_review`` requests, oldest first.

        Returns ``(items, total)`` where each item is a dict with the
        fields needed by ``ManualReviewListItem``.
        """
        now = datetime.now(timezone.utc)
        q = (
            self.db.query(MedicationRequest)
            .filter(MedicationRequest.status == "pending_manual_review")
            .order_by(MedicationRequest.created_at.asc())
        )
        total = q.count()
        rows = q.offset(skip).limit(limit).all()

        # Batch-load patients for the page.
        patient_ids = {r.patient_id for r in rows}
        patients = {
            str(p.id): p for p in self.user_repo.get_many_by_id(patient_ids)
        }

        items: list[dict] = []
        for r in rows:
            patient = patients.get(str(r.patient_id))
            patient_name = patient.name if patient else "Deleted"
            patient_phone = patient.phone if patient else "—"

            # Resolve lock metadata
            locked_by_name = None
            if r.manual_review_locked_by:
                locker = self.user_repo.get_by_id(str(r.manual_review_locked_by))
                locked_by_name = locker.name if locker else None

            waiting_seconds = max(0, int((now - to_aware_utc(r.created_at)).total_seconds()))
            expires_at = to_aware_utc(r.manual_review_expires_at) if r.manual_review_expires_at else None
            seconds_remaining = max(
                0,
                int(
                    (expires_at - now).total_seconds()
                    if expires_at
                    else 0
                ),
            )

            items.append(
                {
                    "id": r.id,
                    "patient_name": patient_name,
                    "patient_phone": patient_phone,
                    "submitted_at": r.created_at,
                    "waiting_seconds": waiting_seconds,
                    "expires_at": r.manual_review_expires_at,
                    "seconds_remaining": seconds_remaining,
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

    def _acquire_lock(
        self, request: MedicationRequest, admin: User
    ) -> dict:
        """Try to acquire the review lock for this admin.

        Returns the lock status dict.  Raises 423 Locked if another
        admin holds a non-expired lock.
        """
        now = datetime.now(timezone.utc)
        admin_id = uuid.UUID(str(admin.id))

        # If the request is locked by a different admin with a live lock,
        # refuse.
        lock_exp = to_aware_utc(request.manual_review_lock_expires_at) if request.manual_review_lock_expires_at else None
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

        # Acquire or renew the lock.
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
        """Load the manual review detail, acquiring/renewing the lock.

        Raises 404 if not found or not in ``pending_manual_review`` status.
        Raises 423 if locked by another admin (see :meth:`_acquire_lock`).
        """
        request = self._get_pending_review(review_id)
        lock_status = self._acquire_lock(request, admin)

        now = datetime.now(timezone.utc)
        patient = self.user_repo.get_by_id(str(request.patient_id))
        patient_name = patient.name if patient else "Deleted"
        patient_phone = patient.phone if patient else "—"
        expires_at = to_aware_utc(request.manual_review_expires_at) if request.manual_review_expires_at else None
        seconds_remaining = max(
            0,
            int(
                (expires_at - now).total_seconds()
                if expires_at
                else 0
            ),
        )

        return {
            "id": request.id,
            "patient_name": patient_name,
            "patient_phone": patient_phone,
            "submitted_at": request.created_at,
            "expires_at": request.manual_review_expires_at,
            "seconds_remaining": seconds_remaining,
            "description": request.description,
            "lock": lock_status,
            "image_path": request.image_path,
        }

    def heartbeat(self, review_id: str, admin: User) -> dict:
        """Renew the review lock if held by this admin. 404 if not held."""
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
        """Clear the lock on this request."""
        request.manual_review_locked_by = None
        request.manual_review_lock_expires_at = None
        self.db.flush()

    def cancel_review(self, review_id: str, admin: User) -> None:
        """Release the lock if held by this admin."""
        request = self._get_pending_review(review_id)
        admin_id = uuid.UUID(str(admin.id))
        if (
            request.manual_review_locked_by
            and str(request.manual_review_locked_by) == str(admin_id)
        ):
            self._release_lock(request)

    # --- actions ---

    def redact(self, review_id: str, admin: User, new_image: UploadFile) -> dict:
        """Replace the request's image with an admin-redacted version.

        The original file is deleted best-effort (post-commit) and the
        status stays ``pending_manual_review`` — the admin still has to
        approve or reject the (now-redacted) request explicitly. This
        method is the standalone counterpart to ``approve_with_edit``:
        here, the swap happens first, the status flip happens later.

        The redaction is an irreversible change — there's no rollback to
        the original image. The audit row records the action so an
        operator can reconstruct what happened.
        """
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        # Save the new image (reuses the patient upload pipeline so we get
        # type/size/magic-byte checks and EXIF strip for free).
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

        # Audit before the file delete so the row is durable even if the
        # filesystem call below raises. The detail is intentionally
        # neutral about the file-delete outcome — the actual deletion
        # happens post-commit and may fail; a warning is logged below.
        self.audit.log_action(
            action="manual_review_redacted",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details=(
                "Admin replaced the request image with a redacted version."
            ),
        )

        self.db.commit()
        # Best-effort: a stray file deletion error must not roll back the
        # DB write. The audit row already records the change.
        try:
            storage = get_storage()
            storage.delete(old_path)
        except Exception as exc:
            logger.warning(
                "manual_review_service.redact: failed to delete original "
                "image %s for request %s: %s", old_path, review_id, exc,
            )

        return {
            "message": "Manual review image redacted.",
            "request_id": request.id,
            "image_path": new_path,
            "status": request.status,
        }

    def approve(self, review_id: str, admin: User) -> dict:
        """Approve a manual review. status → active, fan-out to pharmacists."""
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        request.status = "active"
        request.manual_review_locked_by = None
        request.manual_review_lock_expires_at = None
        request.manual_review_expires_at = None
        now = datetime.now(timezone.utc)
        request.expires_at = now + timedelta(hours=MANUAL_REVIEW_TTL_HOURS)
        self.db.flush()

        # Audit
        self.audit.log_action_and_publish(
            action="manual_review_approved",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details="Manual crop approved by admin (no crop edit).",
        )

        # Notify the patient
        NotificationService(self.db).notify_user(
            user_id=request.patient_id,
            type_=TYPE_MANUAL_REVIEW_APPROVED,
            title="Request Approved",
            message=(
                "Your prescription request has been approved and "
                "is now visible to pharmacies."
            ),
        )

        # Farm out to matching pharmacists (same fan-out as a normal
        # ``create_request``).
        self._fan_out_to_matching_pharmacists(request)

        self.db.commit()
        cache.delete(KEY_DASHBOARD_STATS)
        # Metric
        try:
            from app.core.metrics import medication_requests_created_total
            medication_requests_created_total.labels(status="active").inc()
        except Exception:
            pass

        return {
            "message": "Manual review approved.",
            "request_id": request.id,
            "status": "active",
        }

    def approve_with_edit(
        self, review_id: str, admin: User, new_image: UploadFile
    ) -> dict:
        """Approve a manual review with an admin-edited crop image."""
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        # Validate + save the new image (reuses the existing pipeline).
        try:
            new_path = _save_image_passthrough(self.db, new_image)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail=f"Failed to save edited image: {exc}",
            ) from exc

        # Delete the old image file (best-effort).
        old_path = request.image_path
        request.image_path = new_path
        self.db.flush()
        self._safe_delete_file(old_path)

        # Now approve (same as approve() above).
        request.status = "active"
        request.manual_review_locked_by = None
        request.manual_review_lock_expires_at = None
        request.manual_review_expires_at = None
        now = datetime.now(timezone.utc)
        request.expires_at = now + timedelta(hours=MANUAL_REVIEW_TTL_HOURS)
        self.db.flush()

        self.audit.log_action(
            action="manual_review_approved",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details="Manual crop approved by admin (with crop edit).",
        )

        NotificationService(self.db).notify_user(
            user_id=request.patient_id,
            type_=TYPE_MANUAL_REVIEW_APPROVED,
            title="Request Approved",
            message=(
                "Your prescription request has been approved and "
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
            "message": "Manual review approved with edited crop.",
            "request_id": request.id,
            "status": "active",
        }

    def reject(
        self, review_id: str, admin: User, reason: str | None = None
    ) -> None:
        """Reject a manual review. Deletes the request and the image file."""
        request = self._get_pending_review(review_id)
        self._check_lock(request, admin)

        image_path = request.image_path

        # Audit before cascade (the row is about to be deleted).
        details = "Manual crop rejected by admin."
        if reason:
            details += f" Reason: {reason}"

        # Notify the patient BEFORE the row is gone (we still have the
        # patient_id).
        patient_id = request.patient_id
        self.audit.log_action_and_publish(
            action="manual_review_rejected",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=admin.id,
            entity_id=request.id,
            details=details,
        )

        NotificationService(self.db).notify_user(
            user_id=patient_id,
            type_=TYPE_MANUAL_REVIEW_REJECTED,
            title="Request Rejected",
            message=(
                f"Your request has been rejected{': ' + reason if reason else '.'} "
                "Please submit a new photo."
            ),
        )

        # Delete the row (CASCADE takes care of related data).
        self.db.delete(request)
        self.db.flush()

        # Delete the image file (best-effort).
        self._safe_delete_file(image_path)

        self.db.commit()
        cache.delete(KEY_DASHBOARD_STATS)

    # --- scheduler ---

    def expire_manual_reviews(self) -> int:
        """Expire ``pending_manual_review`` requests past their deadline.

        Called by the scheduler.  Deletes the row, the image file, and
        notifies the patient.  Returns the count of expired rows.
        """
        now = datetime.now(timezone.utc)
        rows = (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.status == "pending_manual_review",
                MedicationRequest.manual_review_expires_at < now,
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

            # Bulk-expire: write one batch audit row and fan out per
            # patient notification for best-effort UX.
            self.audit.log_action_and_publish(
                action="manual_review_expired",
                entity_type=ENTITY_MEDICATION_REQUEST,
                actor_user_id=None,  # system event
                entity_id=req.id,
                details="Manual review expired without admin action.",
            )
            notifier.notify_user(
                user_id=patient_id,
                type_=TYPE_MANUAL_REVIEW_EXPIRED,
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
        """Load a ``MedicationRequest`` in ``pending_manual_review`` status.

        Raises 404 if not found or not in the correct status.
        """
        try:
            uid = uuid.UUID(str(review_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Review not found.",
            )
        request = self.db.query(MedicationRequest).filter(
            MedicationRequest.id == uid,
            MedicationRequest.status == "pending_manual_review",
        ).first()
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Review not found.",
            )
        return request

    def _check_lock(
        self, request: MedicationRequest, admin: User
    ) -> None:
        """Verify this admin holds a live lock on the request.

        Raises 423 if the lock is held by another admin or if no
        live lock is held by this admin.  Called by approve/reject
        after the admin has acquired the lock via ``get_detail``.
        """
        admin_id = uuid.UUID(str(admin.id))
        now = datetime.now(timezone.utc)
        lock_exp = to_aware_utc(request.manual_review_lock_expires_at) if request.manual_review_lock_expires_at else None

        # Lock held by another admin and still live.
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

        # No lock or expired lock: this admin must re-acquire via get_detail.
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
        """Notify every approved pharmacist whose wilaya codes intersect
        the request's codes.  Mirrors the fan-out in ``create_request``.
        """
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
    """Reuse the image save logic from ``medication_request_service``.

    This function wraps ``_save_image`` (which is a private method on
    ``MedicationRequestService``) by calling the underlying standalone
    implementation.  Since ``_save_image`` is actually a method bound to
    an instance, we create a temporary service instance to reuse it.
    """
    from app.services.medication_request_service import (
        MedicationRequestService,
    )

    svc = MedicationRequestService(_db)
    return svc._save_image(image)
