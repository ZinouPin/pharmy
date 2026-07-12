from datetime import datetime, timezone
from pathlib import Path

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

import uuid

from app.core.config import settings
from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.schemas.admin import DashboardStats, PendingPharmacistRead
from app.services.audit_log_service import ENTITY_USER, AuditLogService
from app.services.cache_service import cache, KEY_DASHBOARD_STATS
from app.services.notification_service import NotificationService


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
        self.audit = AuditLogService(db)

    # --- dashboard ---

    def get_dashboard_stats(self) -> DashboardStats:
        cached = cache.get_json(KEY_DASHBOARD_STATS)
        if cached is not None:
            return DashboardStats(**cached)
        now = datetime.now(timezone.utc)
        stats = DashboardStats(
            total_users=self.user_repo.count_total(),
            total_patients=self.user_repo.count_by_role("patient"),
            total_pharmacists=self.user_repo.count_by_role("pharmacist"),
            pending_pharmacists=self.user_repo.count_pharmacists_by_status("pending"),
            active_requests=self.request_repo.count_global_active_unexpired(now),
            fulfilled_requests=self.request_repo.count_global_by_status("fulfilled"),
        )
        cache.set_json(KEY_DASHBOARD_STATS, stats.model_dump(), ttl=60)
        return stats

    # --- pending pharmacists ---

    def get_pending_pharmacists(self) -> list[PendingPharmacistRead]:
        rows = self.profile_repo.list_pending_pharmacists()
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

    def get_pharmacist_document_path(self, user_id: str) -> Path:
        """Resolve the absolute path of a pharmacist's proof document.

        Reuses the same UPLOAD_DIR-rooted path resolution pattern as
        MedicationRequestService.get_request_image_path. The caller (route) is
        responsible for returning a FileResponse; this method only resolves the
        path and checks existence. Authorization (admin-only) is enforced at the
        route layer via get_current_admin.

        ``proof_document_path`` is treated as untrusted input: the path is
        resolved and verified to stay INSIDE ``UPLOAD_DIR`` (see
        :func:`_safe_join_under`) so traversal sequences (``../``, ``..\\``,
        absolute paths, symlink escapes) cannot reach files outside the
        configured document directory.
        """
        profile = self.profile_repo.get_by_user_id(user_id)
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacist profile not found.",
            )

        abs_path = _safe_join_under(settings.UPLOAD_DIR, profile.proof_document_path)

        if not abs_path.is_file():
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Verification document not found.",
            )

        return abs_path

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
