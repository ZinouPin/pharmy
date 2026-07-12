"""Admin-managed phone-disclosure perk for pharmacists.

Each pharmacist has a ``phone_perk_granted`` boolean on their
``pharmacist_profiles`` row. The perk is OFF by default and must be
explicitly granted by an administrator via ``POST /admin/pharmacies/{id}/phone-perk``.

The privacy boundary is enforced at the request READ site, not here: the
service only flips the flag. The ``/requests/active`` and ``/requests/search``
handlers consult the flag (per request, never from cache) to decide which
Pydantic schema variant to serialize — :class:`UserPublic` (no phone) or
:class:`UserWithPhoneRead` (phone). See AGENTS.md "Phone perk".

We always issue a single ``commit()`` that bundles the flag flip + the audit
entry, and bust the cached dashboard stats so the admin UI reflects the
change without waiting for the TTL.
"""
from __future__ import annotations

import uuid
from typing import Literal

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.schemas.admin import PharmacyAdminRead
from app.services.audit_log_service import ENTITY_PHARMACY, AuditLogService
from app.services.cache_service import KEY_DASHBOARD_STATS, cache


class PharmacyPerkService:
    """List + grant + revoke the phone-disclosure perk per pharmacist."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.user_repo = UserRepository(db)
        self.profile_repo = PharmacistProfileRepository(db)
        self.audit = AuditLogService(db)

    # --- listing ---

    def list_pharmacies(
        self,
        *,
        perk: bool | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[PharmacyAdminRead]:
        """Return pharmacists joined with their profiles, newest first.

        ``perk``: filter to grants-only (True), revokes-only (False), or all
        (None). The join is INNER — a pharmacist without a profile cannot be
        listed here.
        """
        rows = self.profile_repo.list_pharmacies_with_perk_filter(
            perk=perk, limit=limit, offset=offset,
        )
        return [
            PharmacyAdminRead(
                user_id=user.id,
                phone=user.phone,
                name=user.name,
                pharmacy_name=profile.pharmacy_name,
                pharmacy_address=profile.pharmacy_address,
                wilaya_codes=profile.wilaya_codes,
                status=user.status,
                phone_perk_granted=profile.phone_perk_granted,
                created_at=user.created_at,
            )
            for user, profile in rows
        ]

    # --- mutations ---

    def _resolve_target(self, user_id: str) -> tuple[User, object]:
        """Locate the target pharmacist + profile. 404/400 mirrors the
        pharmacist moderation helpers in :class:`AdminService`.
        """
        try:
            uid = uuid.UUID(str(user_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacy not found.",
            )
        user = self.user_repo.get_by_id(uid)
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacy not found.",
            )
        if user.role != "pharmacist":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="User is not a pharmacist.",
            )
        profile = self.profile_repo.get_by_user_id(uid)
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Pharmacist has no profile.",
            )
        return user, profile

    def _flip(
        self,
        user_id: str,
        actor: User,
        *,
        target_state: bool,
        action: Literal["phone_perk_granted", "phone_perk_revoked"],
        already_msg: str,
        success_msg: str,
    ) -> tuple[User, object]:
        """Idempotently set ``phone_perk_granted`` to ``target_state``.

        Mirrors the suspend/reactivate pattern: if the flag already matches,
        return early (audit NOT issued, no commit, no cache bust). This keeps
        repeated admin clicks safe and avoids polluting the audit log.
        """
        user, profile = self._resolve_target(user_id)
        if profile.phone_perk_granted is target_state:
            return user, profile

        profile.phone_perk_granted = target_state
        self.db.flush()
        self.audit.log_action(
            action=action,
            entity_type=ENTITY_PHARMACY,
            actor_user_id=actor.id,
            entity_id=user.id,
            details=success_msg,
        )
        cache.delete(KEY_DASHBOARD_STATS)
        self.db.commit()
        # Refresh so the returned object reflects the committed state.
        self.db.refresh(profile)
        return user, profile

    def grant_perk(self, user_id: str, actor: User) -> tuple[User, object]:
        """Grant the phone-perk flip on. Idempotent."""
        return self._flip(
            user_id,
            actor,
            target_state=True,
            action="phone_perk_granted",
            already_msg="already granted",
            success_msg="Pharmacist granted the phone-disclosure perk.",
        )

    def revoke_perk(self, user_id: str, actor: User) -> tuple[User, object]:
        """Revoke the phone-perk flip. Idempotent."""
        return self._flip(
            user_id,
            actor,
            target_state=False,
            action="phone_perk_revoked",
            already_msg="already revoked",
            success_msg="Pharmacist phone-disclosure perk revoked.",
        )
