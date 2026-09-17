"""Admin-managed perks for pharmacists.

Each pharmacist has two admin-managed boolean perks on their
``pharmacist_profiles`` row:

  * ``phone_perk_granted`` — when True, this pharmacist sees the patient's
    phone number on incoming medication requests at /requests/active and
    /requests/search. Default False; admin must opt in.
  * ``navigation_perk_granted`` — when True, the patient who accepts this
    pharmacy's YES response gets a navigation icon on the response card and
    Google Maps directions auto-open on accept. Default False; admin must
    opt in. Uses ``pharmacy_address`` as the destination (no lat/lng
    needed; Google handles geocoding).

The privacy boundary is enforced at the request READ site, not here: the
service only flips the flag. The /requests/active and /requests/search
handlers consult the phone flag (per request, never from cache) to decide
which Pydantic schema variant to serialize — :class:`UserPublic` (no phone)
or :class:`UserWithPhoneRead` (phone). The patient detail handler consults
the navigation flag to populate ``PatientResponseItem.navigation_perk_granted``
on YES responses only. See AGENTS.md "Phone perk" and "Navigation perk".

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
    """List + grant + revoke perks per pharmacist."""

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
        navigation_perk: bool | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[PharmacyAdminRead]:
        """Return pharmacists joined with their profiles, newest first.

        ``perk``: filter to phone-perk grants-only (True), revokes-only (False),
        or all (None).
        ``navigation_perk``: same filter for the navigation perk. The two
        filters AND together when both are set.
        """
        rows = self.profile_repo.list_pharmacies_with_perk_filter(
            perk=perk,
            navigation_perk=navigation_perk,
            limit=limit,
            offset=offset,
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
                navigation_perk_granted=profile.navigation_perk_granted,
                gps_latitude=profile.gps_latitude,
                gps_longitude=profile.gps_longitude,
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
        field_name: Literal["phone_perk_granted", "navigation_perk_granted"],
        action_granted: str,
        action_revoked: str,
        success_msg_grant: str,
        success_msg_revoke: str,
    ) -> tuple[User, object]:
        """Idempotently set ``field_name`` on the pharmacist's profile to ``target_state``.

        Mirrors the suspend/reactivate pattern: if the flag already matches,
        return early (audit NOT issued, no commit, no cache bust). This keeps
        repeated admin clicks safe and avoids polluting the audit log.
        """
        user, profile = self._resolve_target(user_id)
        current = getattr(profile, field_name)
        if current == target_state:
            return user, profile

        setattr(profile, field_name, target_state)
        self.db.flush()
        action = action_granted if target_state else action_revoked
        details = success_msg_grant if target_state else success_msg_revoke
        self.audit.log_action(
            action=action,
            entity_type=ENTITY_PHARMACY,
            actor_user_id=actor.id,
            entity_id=user.id,
            details=details,
        )
        cache.delete(KEY_DASHBOARD_STATS)
        self.db.commit()
        # Refresh so the returned object reflects the committed state.
        self.db.refresh(profile)
        return user, profile

    # --- phone perk (unchanged behaviour) ---

    def grant_perk(self, user_id: str, actor: User) -> tuple[User, object]:
        """Grant the phone-perk. Idempotent."""
        return self._flip(
            user_id,
            actor,
            target_state=True,
            field_name="phone_perk_granted",
            action_granted="phone_perk_granted",
            action_revoked="phone_perk_revoked",
            success_msg_grant="Pharmacist granted the phone-disclosure perk.",
            success_msg_revoke="Pharmacist phone-disclosure perk revoked.",
        )

    def revoke_perk(self, user_id: str, actor: User) -> tuple[User, object]:
        """Revoke the phone-perk. Idempotent."""
        return self._flip(
            user_id,
            actor,
            target_state=False,
            field_name="phone_perk_granted",
            action_granted="phone_perk_granted",
            action_revoked="phone_perk_revoked",
            success_msg_grant="Pharmacist granted the phone-disclosure perk.",
            success_msg_revoke="Pharmacist phone-disclosure perk revoked.",
        )

    # --- navigation perk ---

    def grant_navigation_perk(self, user_id: str, actor: User) -> tuple[User, object]:
        """Grant the navigation perk. Idempotent.

        When granted, the patient who accepts this pharmacy's YES response
        gets a navigation icon on the response card and Google Maps
        directions auto-open on accept.
        """
        return self._flip(
            user_id,
            actor,
            target_state=True,
            field_name="navigation_perk_granted",
            action_granted="navigation_perk_granted",
            action_revoked="navigation_perk_revoked",
            success_msg_grant="Pharmacist granted the navigation perk.",
            success_msg_revoke="Pharmacist navigation perk revoked.",
        )

    def revoke_navigation_perk(self, user_id: str, actor: User) -> tuple[User, object]:
        """Revoke the navigation perk. Idempotent."""
        return self._flip(
            user_id,
            actor,
            target_state=False,
            field_name="navigation_perk_granted",
            action_granted="navigation_perk_granted",
            action_revoked="navigation_perk_revoked",
            success_msg_grant="Pharmacist granted the navigation perk.",
            success_msg_revoke="Pharmacist navigation perk revoked.",
        )
