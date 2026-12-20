from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

import uuid

from app.core.config import settings
from app.core.storage import get_storage
from app.core.timeutil import to_aware_utc
from app.models.audit_log import AuditLog
from app.models.medication_request import MedicationRequest
from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.notification_repository import NotificationRepository
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.schemas.admin import (
    DashboardStats,
    DeleteImpactRead,
    PendingPharmacistRead,
    UserDeletedCounts,
    UserDeleteResponse,
)
from app.services.audit_log_service import ENTITY_USER, AuditLogService
from app.services.cache_service import cache, KEY_DASHBOARD_STATS
from app.services.notification_service import NotificationService
from app.services.refresh_token_service import RefreshTokenService
from app.core.metrics import admin_photo_purge_total


def _safe_join_under(base_dir: str, relative_path: str) -> Path:
    """Join ``relative_path`` under ``base_dir`` and reject path traversal.

    Resolves symlinks/``..``/``.`` sequences with :func:`Path.resolve` and
    verifies the resolved path remains INSIDE ``base_dir``. Any escape attempt
    (``../``, ``..\\``, absolute paths, symlink escapes) yields a 404 so no
    information about the on-disk layout leaks.

    ``relative_path`` comes from persisted DB data (e.g. ``proof_document_path``)
    that — while server-generated at write time — is treated as untrusted here as
    defence in depth.
    """
    base = Path(base_dir).resolve()
    # ``relative_path`` may be ``""`` (no document) — resolve against base.
    candidate = (base / relative_path).resolve()
    try:
        candidate.relative_to(base)
    except ValueError:
        # Resolved path escapes the configured base directory.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Verification document not found.",
        )
    return candidate


class AdminService:
    """Platform administration: stats, pharmacist moderation, document review."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.user_repo = UserRepository(db)
        self.profile_repo = PharmacistProfileRepository(db)
        self.request_repo = MedicationRequestRepository(db)
        self.notifications = NotificationRepository(db)
        self.audit = AuditLogService(db)

    # --- dashboard ---

    def get_dashboard_stats(self) -> DashboardStats:
        cached = cache.get_json(KEY_DASHBOARD_STATS)
        if cached is not None:
            return DashboardStats(**cached)
        now = datetime.now(timezone.utc)

        def _count_audit_action(action: str) -> int:
            return self.db.query(AuditLog).filter(AuditLog.action == action).count()

        stats = DashboardStats(
            total_users=self.user_repo.count_total(),
            total_patients=self.user_repo.count_by_role("patient"),
            total_pharmacists=self.user_repo.count_by_role("pharmacist"),
            pending_pharmacists=self.user_repo.count_pharmacists_by_status("pending"),
            active_requests=self.request_repo.count_global_active_unexpired(now),
            fulfilled_requests=self.request_repo.count_global_by_status("fulfilled"),
            pending_manual_reviews=self.request_repo.count_global_by_status("pending_manual_review"),
            approved_manual_reviews=_count_audit_action("manual_review_approved"),
            rejected_manual_reviews=_count_audit_action("manual_review_rejected"),
            expired_manual_reviews=_count_audit_action("manual_review_expired"),
            pending_compliance_reviews=self.request_repo.count_global_by_status("compliance_review_pending"),
        )
        cache.set_json(KEY_DASHBOARD_STATS, stats.model_dump(), ttl=60)
        return stats

    # --- pending pharmacists ---

    def get_pending_pharmacists(
        self, limit: int = 100, offset: int = 0
    ) -> list[PendingPharmacistRead]:
        rows = self.profile_repo.list_pending_pharmacists(limit=limit, offset=offset)
        return [
            PendingPharmacistRead(
                user_id=user.id,
                name=user.name,
                phone=user.phone,
                pharmacy_name=profile.pharmacy_name,
                pharmacy_address=profile.pharmacy_address,
                wilaya_codes=profile.wilaya_codes,
                created_at=user.created_at,
            )
            for user, profile in rows
        ]

    # --- moderation ---

    def _get_pending_pharmacist(self, user_id: str) -> User:
        user = self.user_repo.get_by_id(user_id)
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User not found.",
            )
        if user.role != "pharmacist":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User is not a pharmacist.",
            )
        # Only pending pharmacists may be moderated. Already-approved/rejected
        # yields a clean 400 so the admin knows no transition happened.
        if user.status != "pending":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Pharmacist is already {user.status}.",
            )
        return user

    def approve_pharmacist(self, user_id: str, actor: User) -> User:
        # Normalize once; NotificationService needs a UUID, not a string.
        try:
            uid = uuid.UUID(str(user_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User not found.",
            )

        # Atomic UPDATE with WHERE status='pending' — the database is the
        # source of truth. If zero rows match, the pharmacist is no longer
        # pending (or doesn't exist / isn't a pharmacist).
        success = self.user_repo.atomic_transition_pharmacist_status(
            uid, from_status="pending", to_status="approved"
        )
        if not success:
            user = self.user_repo.get_by_id(uid)
            if user is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="User not found.",
                )
            if user.role != "pharmacist":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="User is not a pharmacist.",
                )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Pharmacist is already {user.status}.",
            )
        # Audit (best-effort; never breaks the approval).
        self.audit.log_action(
            action="pharmacist_approved",
            entity_type=ENTITY_USER,
            actor_user_id=actor.id,
            entity_id=uid,
            details="Pharmacist account approved by admin.",
        )
        # Notify the pharmacist.
        NotificationService(self.db).notify_user(
            user_id=uid,
            type_="pharmacist_approved",
            title="Account Approved",
            message=(
                "Your pharmacist account has been approved. "
                "You can now respond to medication requests."
            ),
        )
        # Single commit of the status change + audit + notification.
        self.db.commit()
        # Re-fetch so the returned ORM object reflects the committed state.
        cache.delete(KEY_DASHBOARD_STATS)
        cache.delete_user_auth(user_id)
        updated = self.user_repo.get_by_id(uid)
        assert updated is not None
        return updated

    def reject_pharmacist(self, user_id: str, actor: User) -> User:
        # Normalize once; NotificationService needs a UUID, not a string.
        try:
            uid = uuid.UUID(str(user_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User not found.",
            )

        # Atomic UPDATE with WHERE status='pending' — the database is the
        # source of truth. If zero rows match, the pharmacist is no longer
        # pending (or doesn't exist / isn't a pharmacist).
        success = self.user_repo.atomic_transition_pharmacist_status(
            uid, from_status="pending", to_status="rejected"
        )
        if not success:
            user = self.user_repo.get_by_id(uid)
            if user is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="User not found.",
                )
            if user.role != "pharmacist":
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="User is not a pharmacist.",
                )
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Pharmacist is already {user.status}.",
            )
        # Audit (best-effort; never breaks the rejection).
        self.audit.log_action(
            action="pharmacist_rejected",
            entity_type=ENTITY_USER,
            actor_user_id=actor.id,
            entity_id=uid,
            details="Pharmacist account rejected by admin.",
        )
        # Notify the pharmacist.
        NotificationService(self.db).notify_user(
            user_id=uid,
            type_="pharmacist_rejected",
            title="Account Rejected",
            message=(
                "Your pharmacist account has been rejected. "
                "Please contact support for more information."
            ),
        )
        # Single commit of the status change + audit + notification.
        self.db.commit()
        # Re-fetch so the returned ORM object reflects the committed state.
        cache.delete(KEY_DASHBOARD_STATS)
        cache.delete_user_auth(user_id)
        updated = self.user_repo.get_by_id(uid)
        assert updated is not None
        return updated

    # --- verification document ---

    def get_pharmacist_document_key(self, user_id: str) -> str:
        """Return the storage key for a pharmacist's proof document.

        Reuses the same pattern as
        :meth:`MedicationRequestService.get_request_image_key`. The route
        resolves the key via the Storage abstraction; this method only
        checks authorization and existence.

        ``proof_document_path`` is treated as untrusted input — the
        storage backend is responsible for its own traversal / escape
        protection (see ``Storage._resolve``).
        """
        from app.core.storage import get_storage

        profile = self.profile_repo.get_by_user_id(user_id)
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacist profile not found.",
            )

        key = profile.proof_document_path
        if not get_storage().exists(key):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Proof document not found.",
            )

        return key

    # --- user management ---

    def list_users(
        self,
        role: str | None = None,
        status: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[User]:
        """List users with optional role and status filters, newest first."""
        return self.user_repo.list_users(
            role=role,
            status=status,
            limit=limit,
            offset=offset,
        )

    def get_user(self, user_id: str) -> User:
        """Get a user by ID. Raises 404 if not found."""
        user = self.user_repo.get_by_id(user_id)
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="User not found.",
            )
        return user

    def suspend_user(self, user_id: str, actor: User) -> User:
        """Suspend a user. Admin cannot suspend themselves. Idempotent.

        Also bumps token_version (Objective 6) so any outstanding access token
        is rejected on the next request — the suspension takes effect
        immediately, not at token expiry.
        """
        if str(user_id) == str(actor.id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot suspend your own account.",
            )
        user = self.get_user(user_id)
        if user.status == "suspended":
            return user
        updated = self.user_repo.update_status(user, "suspended")
        # Invalidate outstanding tokens immediately.
        self.user_repo.increment_token_version(updated)
        RefreshTokenService(self.db).revoke_all_for_user(user.id)
        NotificationService(self.db).notify_user(
            user_id=user.id,
            type_="account_suspended",
            title="Account Suspended",
            message="Your account has been suspended by an administrator.",
        )
        self.audit.log_action(
            action="user_suspended",
            entity_type=ENTITY_USER,
            actor_user_id=actor.id,
            entity_id=updated.id,
            details="User account suspended by admin; tokens invalidated.",
        )
        cache.delete(KEY_DASHBOARD_STATS)
        cache.delete_user_auth(str(user.id))
        # Single commit of the status change + token bump + notification + audit.
        self.db.commit()
        return updated

    def reactivate_user(self, user_id: str, actor: User) -> User:
        """Reactivate a suspended user. Idempotent.

        SAFETY (FIX 6): a suspended pharmacist is restored to ``pending`` —
        NOT ``approved``. The previous status model mapped any reactivated
        pharmacist straight to ``approved``, which would silently re-approve a
        pharmacist who had been ``rejected`` before being suspended.

        Because the User model stores only its current status (there is no
        dedicated status-history table), the pre-suspension status cannot be
        determined reliably. Rather than risk an incorrect approval, we send the
        pharmacist back to ``pending`` so an admin must explicitly re-approve
        them — preserving the moderation workflow and never auto-promoting a
        rejected pharmacist. Non-pharmacists (patients/admins) return to
        ``active`` as before, since their status carries no approval semantics.
        """
        user = self.get_user(user_id)
        if user.status != "suspended":
            return user
        if user.role == "pharmacist":
            # Conservative: force re-moderation instead of guessing prior state.
            new_status = "pending"
        else:
            new_status = "active"
        updated = self.user_repo.update_status(user, new_status)
        NotificationService(self.db).notify_user(
            user_id=user.id,
            type_="account_reactivated",
            title="Account Reactivated",
            message=(
                "Your account has been reactivated."
                if user.role != "pharmacist"
                else "Your account has been reactivated and is pending review."
            ),
        )
        self.audit.log_action(
            action="user_reactivated",
            entity_type=ENTITY_USER,
            actor_user_id=actor.id,
            entity_id=updated.id,
            details=(
                "User account reactivated by admin."
                if user.role != "pharmacist"
                else "Pharmacist account reactivated to 'pending' by admin "
                "(re-approval required)."
            ),
        )
        cache.delete(KEY_DASHBOARD_STATS)
        cache.delete_user_auth(str(user.id))
        # Single commit of the status change + notification + audit (repos are
        # transaction-neutral; they flush only).
        self.db.commit()
        return updated

    # --- user deletion (F9.3) ---

    def get_delete_impact(self, user_id: str) -> DeleteImpactRead:
        """Preflight count of what a user deletion will cascade.

        Returns the live counts of:
          * medication_requests owned by the user (patient case)
          * pharmacy_responses authored by the user (pharmacist case)
          * notifications addressed to the user
          * on-disk files that will be removed (prescription images for
            patients, proof document for pharmacists)

        Raises 404 if the user does not exist, 400 if the user is an admin
        (admins cannot be deleted via this endpoint — protection against
        accidental lockout of the platform).
        """
        user = self.get_user(user_id)
        if user.role == "admin":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Admin accounts cannot be deleted via this endpoint.",
            )
        uid = uuid.UUID(str(user.id))
        # Request count
        if user.role == "patient":
            med_requests = (
                self.db.query(MedicationRequest)
                .filter(MedicationRequest.patient_id == uid)
                .count()
            )
        else:
            med_requests = 0
        # Response count (pharmacist case)
        from app.models.pharmacy_response import PharmacyResponse

        if user.role == "pharmacist":
            pharm_responses = (
                self.db.query(PharmacyResponse)
                .filter(PharmacyResponse.pharmacist_id == uid)
                .count()
            )
        else:
            pharm_responses = 0
        # Notification count
        from app.models.notification import Notification

        notifs = (
            self.db.query(Notification)
            .filter(Notification.user_id == uid)
            .count()
        )
        # File count: prescription images for patients, proof document for pharmacists
        files = 0
        storage = get_storage()
        if user.role == "patient":
            for req in (
                self.db.query(MedicationRequest)
                .filter(MedicationRequest.patient_id == uid)
                .all()
            ):
                if req.image_path and storage.exists(req.image_path):
                    files += 1
        elif user.role == "pharmacist":
            profile = self.profile_repo.get_by_user_id(user_id)
            if profile and profile.proof_document_path:
                # Count it even if the file is already gone on disk — the
                # impact endpoint tells the admin "we will try to delete this".
                files += 1
        return DeleteImpactRead(
            medication_requests=med_requests,
            pharmacy_responses=pharm_responses,
            notifications=notifs,
            files_to_delete=files,
        )

    def delete_user(self, user_id: str, actor: User) -> UserDeleteResponse:
        """Hard-delete a user with CASCADE.

        CASCADE rules (see backend/app/models/):
          * medication_requests.patient_id       → CASCADE
          * pharmacist_profiles.user_id          → CASCADE
          * pharmacy_responses.pharmacist_id     → CASCADE
          * notifications.user_id                → CASCADE
          * audit_logs.actor_user_id             → SET NULL (row stays, actor anonymised)
          * login_attempts.user_id               → SET NULL
          * system_settings.updated_by           → SET NULL
          * medication_requests.accepted_response_id / fulfilled_by_response_id
              → SET NULL (the underlying pharmacy_responses row is CASCADE'd;
                the request's pointers become NULL via SET NULL).

        Raises 404 if the user does not exist, 400 if the user is an admin
        OR the actor is deleting themselves, 400 if the user is the acting
        admin (self-deletion guard).
        """
        if str(user_id) == str(actor.id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You cannot delete your own account.",
            )
        user = self.get_user(user_id)
        if user.role == "admin":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Admin accounts cannot be deleted via this endpoint.",
            )
        uid = uuid.UUID(str(user.id))

        # 1. Snapshot the impact (the cascade will wipe the rows; we need
        #    the counts for the response envelope).
        impact = self.get_delete_impact(user_id)

        # 2. Collect file paths to remove AFTER the CASCADE (so we don't
        #    try to delete files for rows that are about to disappear).
        files_to_delete: list[str] = []
        storage = get_storage()
        if user.role == "patient":
            for req in (
                self.db.query(MedicationRequest)
                .filter(MedicationRequest.patient_id == uid)
                .all()
            ):
                if req.image_path:
                    files_to_delete.append(req.image_path)
        elif user.role == "pharmacist":
            profile = self.profile_repo.get_by_user_id(user_id)
            if profile and profile.proof_document_path:
                files_to_delete.append(profile.proof_document_path)

        # 3. Write the audit row BEFORE the delete so the actor is recorded.
        #    ``entity_id`` is the target's UUID — it will be a stale pointer
        #    after the delete, but that's intentional (the audit trail must
        #    be immutable).
        self.audit.log_action(
            action="user_deleted",
            entity_type=ENTITY_USER,
            actor_user_id=actor.id,
            entity_id=uid,
            # P1-5 fix: do NOT embed the phone in the audit detail. The
            # AI Constitution prohibits PII in durable audit logs. The
            # user's id is on the row as entity_id; recording the phone
            # here would re-create the PII in a never-purged log after
            # the user row itself is gone.
            details=(
                f"User (role={user.role}) deleted by admin. "
                f"Cascaded: {impact.medication_requests} requests, "
                f"{impact.pharmacy_responses} responses, "
                f"{impact.notifications} notifications, "
                f"{len(files_to_delete)} files."
            ),
        )

        # 4. Hard-delete the user. CASCADE rules handle the rest.
        self.db.delete(user)
        self.db.flush()

        # 5. Remove the on-disk files. Best-effort: a missing file is fine
        #    (idempotent), but a permission error is logged and does NOT
        #    roll back the DB delete (the user's data is already gone).
        deleted_files = 0
        for key in files_to_delete:
            try:
                storage.delete(key)
                deleted_files += 1
            except Exception as exc:
                # Best-effort: log and continue. The user is already deleted
                # from the DB; we don't want to fail the whole operation
                # because of a stray file.
                import logging
                logging.getLogger(__name__).warning(
                    "delete_user: failed to delete file %s: %s", key, exc
                )

        # 6. Invalidate caches.
        cache.delete(KEY_DASHBOARD_STATS)
        cache.delete_user_auth(str(user.id))

        # 7. Commit. Single transaction for the DB writes; file I/O is
        #    post-commit best-effort.
        self.db.commit()

        return UserDeleteResponse(
            message="User deleted",
            deleted=UserDeletedCounts(
                medication_requests=impact.medication_requests,
                pharmacy_responses=impact.pharmacy_responses,
                notifications=impact.notifications,
                files_to_delete=deleted_files,
            ),
        )

    # --- photo purge (F11) ---

    def get_photo_purge_impact(self) -> dict:
        """Preflight counts for photo-purge operations."""
        from app.services.retention_service import RetentionService

        svc = RetentionService(self.db)
        now = datetime.now(timezone.utc)
        return {
            "total_files": svc.count_images(),
            "stale_files": svc.count_stale_images(now),
        }

    def bulk_purge_stale(self, admin: User) -> dict:
        """Force the retention sweep now. Returns {deleted, duration_seconds}."""
        import time
        from app.services.retention_service import RetentionService
        from app.services.audit_log_service import ENTITY_PHOTO_SWEEP

        now = datetime.now(timezone.utc)
        svc = RetentionService(self.db)
        t0 = time.monotonic()
        deleted = svc.force_sweep_stale(now)
        elapsed = time.monotonic() - t0

        # Summary audit row
        self.audit.log_action(
            action="admin_photo_sweep",
            entity_type=ENTITY_PHOTO_SWEEP,
            actor_user_id=admin.id,
            details=f"Admin forced retention sweep: {deleted} files deleted in {elapsed:.2f}s.",
        )
        self.db.commit()

        # Metrics
        try:
            admin_photo_purge_total.labels(action="stale", status="ok").inc()
        except Exception:
            pass

        cache.delete(KEY_DASHBOARD_STATS)
        return {"deleted": deleted, "duration_seconds": elapsed}

    def bulk_purge_all(self, admin: User, confirm: str) -> dict:
        """Delete EVERY prescription image file regardless of age.

        *confirm* must equal ``"PURGE ALL"`` — typed-string gate.
        DB rows are NEVER touched. Returns {deleted, duration_seconds}.
        """
        if confirm != "PURGE ALL":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Confirm must be exactly 'PURGE ALL'.",
            )
        import time
        from app.services.retention_service import RetentionService
        from app.services.audit_log_service import ENTITY_PHOTO_PURGE

        now = datetime.now(timezone.utc)
        svc = RetentionService(self.db)
        t0 = time.monotonic()
        deleted = svc.force_purge_all(now)
        elapsed = time.monotonic() - t0

        # Summary audit row
        self.audit.log_action(
            action="admin_photo_purge",
            entity_type=ENTITY_PHOTO_PURGE,
            actor_user_id=admin.id,
            details=f"Admin purged ALL prescription images: {deleted} files deleted in {elapsed:.2f}s.",
        )
        self.db.commit()

        # Metrics
        try:
            admin_photo_purge_total.labels(action="all", status="ok").inc()
        except Exception:
            pass

        cache.delete(KEY_DASHBOARD_STATS)
        cache.delete_pattern("admin:ops:*")
        return {"deleted": deleted, "duration_seconds": elapsed}

    # --- photo preview (F11) ---

    def preview_photos(self, scope: str, offset: int = 0, limit: int = 100) -> dict:
        """Paginated preview of prescription-image rows on disk.

        ``scope`` is ``"stale"`` (rows older than the retention window) or
        ``"all"`` (every non-empty ``image_path``). Returns a dict mirroring
        ``AdminPhotoPreviewResponse``. Ordered ``created_at ASC`` so the
        list matches the order the sweep would process them.
        """
        from app.models.user import User

        now = datetime.now(timezone.utc)
        retention = settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS

        base = (
            self.db.query(MedicationRequest, User)
            .join(User, MedicationRequest.patient_id == User.id)
            .filter(MedicationRequest.image_path != "")
            .filter(MedicationRequest.image_path.isnot(None))
        )

        if scope == "stale" and retention > 0:
            cutoff = now - timedelta(seconds=retention)
            base = base.filter(MedicationRequest.created_at < cutoff)
        elif scope == "stale":
            return self._empty_preview(scope, offset, limit, retention)

        total = base.count()
        rows = (
            base.order_by(MedicationRequest.created_at.asc())
            .offset(offset)
            .limit(limit)
            .all()
        )

        from app.schemas.admin import AdminPhotoPreviewItem

        items: list[AdminPhotoPreviewItem] = []
        for med_req, user in rows:
            items.append(AdminPhotoPreviewItem(
                request_id=med_req.id,
                image_path=med_req.image_path,
                created_at=med_req.created_at,
                age_seconds=int((now - to_aware_utc(med_req.created_at)).total_seconds()),
                patient_id=user.id,
                patient_name=user.name,
                patient_phone=user.phone,
            ))

        return {
            "scope": scope,
            "total": total,
            "offset": offset,
            "limit": limit,
            "retention_seconds": retention,
            "items": items,
        }

    @staticmethod
    def _empty_preview(scope: str, offset: int, limit: int, retention: int) -> dict:
        return {
            "scope": scope,
            "total": 0,
            "offset": offset,
            "limit": limit,
            "retention_seconds": retention,
            "items": [],
        }
