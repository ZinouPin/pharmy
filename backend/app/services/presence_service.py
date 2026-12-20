"""Pharmacist presence for Open Services (heartbeat + last-seen).

Effective pharmacy OPEN = approved account AND manual ``is_open`` flag
AND ``last_seen_at`` within ``PRESENCE_THRESHOLD_SECONDS``. Freshness
is evaluated lazily at read time, so a dead app needs no sweep job to
read CLOSED — and ``POST /me/presence/offline`` (keepalive fetch on
tab close) closes a cleanly-exited app within seconds instead of at
threshold expiry.

The heartbeat endpoint intentionally uses the non-maintenance-gated
``get_current_approved_pharmacist`` guard: presence is a liveness
signal, not a business mutation, and maintenance mode must not
mass-close every pharmacy.
"""
from __future__ import annotations

from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.timeutil import to_aware_utc, utcnow
from app.models.pharmacist_profile import PharmacistProfile
from app.models.user import User
from app.repositories.pharmacist_profile_repository import (
    PharmacistProfileRepository,
)


def is_fresh(last_seen_at: datetime | None, *, now: datetime | None = None) -> bool:
    """True iff the heartbeat timestamp is within the presence threshold.

    NULL (never seen) is stale by definition. SQLite returns naive
    datetimes — normalise via ``to_aware_utc`` before comparing (same
    pattern as the manual-review TTL checks).
    """
    if last_seen_at is None:
        return False
    seen = to_aware_utc(last_seen_at)
    current = now if now is not None else utcnow()
    if current.tzinfo is None:
        current = to_aware_utc(current)
    return (current - seen).total_seconds() <= settings.PRESENCE_THRESHOLD_SECONDS


class PresenceService:
    """Record + evaluate pharmacist app presence."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.profile_repo = PharmacistProfileRepository(db)

    def _own_profile(self, pharmacist: User) -> PharmacistProfile:
        profile = self.profile_repo.get_by_user_id(str(pharmacist.id))
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacist profile not found.",
            )
        return profile

    def heartbeat(self, pharmacist: User) -> PharmacistProfile:
        """Record "app alive now". Idempotent; safe to call every 30s."""
        profile = self._own_profile(pharmacist)
        profile.last_seen_at = utcnow()
        self.profile_repo.update(profile)
        self.db.commit()
        self.db.refresh(profile)
        return profile

    def mark_offline(self, pharmacist: User) -> PharmacistProfile:
        """Best-effort immediate close (tab-close beacon). Never 404s a
        missing profile into an error the beacon would retry — a missing
        row already reads CLOSED, so return success either way."""
        profile = self.profile_repo.get_by_user_id(str(pharmacist.id))
        if profile is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacist profile not found.",
            )
        profile.last_seen_at = None
        self.profile_repo.update(profile)
        self.db.commit()
        self.db.refresh(profile)
        return profile

    def set_open(self, pharmacist: User, *, is_open: bool) -> PharmacistProfile:
        """Flip the pharmacist-controlled manual open flag.

        Independent from presence: OPEN still requires a fresh
        heartbeat (evaluated at read time), and CLOSED hides the
        pharmacy even while the app is connected.
        """
        profile = self._own_profile(pharmacist)
        profile.is_open = is_open
        self.profile_repo.update(profile)
        self.db.commit()
        self.db.refresh(profile)
        return profile
