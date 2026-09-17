"""Admin-controlled GPS location for pharmacies.

Each pharmacist profile carries ``gps_latitude`` / ``gps_longitude``,
owned ONLY by admins through this service. The coordinates are the
authoritative source for any geographic use; they are completely
independent from the pharmacist-entered ``pharmacy_address``:

* setting/clearing GPS never touches ``pharmacy_address``;
* editing ``pharmacy_address`` (registration, PUT profile) never touches
  GPS — that path uses a strict 2-field Pydantic schema that cannot
  carry the GPS fields;
* GPS is never exposed on patient, pharmacist-feed, or exchange
  surfaces — only ``GET /admin/pharmacies`` items carry it.

NULL means "no GPS location" (fail-closed: exclude from geo use, never
geocode the visible address as a fallback).
"""
from __future__ import annotations

import uuid

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.services.audit_log_service import ENTITY_PHARMACY, AuditLogService
from app.services.cache_service import KEY_DASHBOARD_STATS, cache


class PharmacyGpsService:
    """Set + clear admin GPS coordinates per pharmacist profile."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.user_repo = UserRepository(db)
        self.profile_repo = PharmacistProfileRepository(db)
        self.audit = AuditLogService(db)

    def _resolve_target(self, user_id: str) -> tuple[User, object]:
        """Locate the target pharmacist + profile. Mirrors the perk service."""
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

    def set_gps_location(
        self, user_id: str, actor: User, *, latitude: float, longitude: float
    ) -> tuple[User, object]:
        """Set the admin GPS coordinates. Range-validated by the schema."""
        user, profile = self._resolve_target(user_id)
        profile.gps_latitude = latitude
        profile.gps_longitude = longitude
        self.db.flush()
        self.audit.log_action(
            action="gps_location_set",
            entity_type=ENTITY_PHARMACY,
            actor_user_id=actor.id,
            entity_id=user.id,
            details="Admin set the pharmacy GPS location.",
        )
        cache.delete(KEY_DASHBOARD_STATS)
        self.db.commit()
        self.db.refresh(profile)
        return user, profile

    def clear_gps_location(self, user_id: str, actor: User) -> tuple[User, object]:
        """Clear the admin GPS coordinates back to NULL (no-GPS state)."""
        user, profile = self._resolve_target(user_id)
        profile.gps_latitude = None
        profile.gps_longitude = None
        self.db.flush()
        self.audit.log_action(
            action="gps_location_cleared",
            entity_type=ENTITY_PHARMACY,
            actor_user_id=actor.id,
            entity_id=user.id,
            details="Admin cleared the pharmacy GPS location.",
        )
        cache.delete(KEY_DASHBOARD_STATS)
        self.db.commit()
        self.db.refresh(profile)
        return user, profile
