"""Pharmacist presence for Open Services (heartbeat + manual open flag).

``POST /me/presence/heartbeat`` records "app alive now" (called every
~30s by the pharmacist app, foreground and throttled-background).
``POST /me/presence/offline`` is the best-effort tab-close beacon that
marks the app CLOSED immediately instead of at threshold expiry.
``PUT /me/open-status`` flips the pharmacist-controlled manual flag.

Auth note: all three use ``get_current_approved_pharmacist`` — NOT the
maintenance-gated ``require_pharmacist_write``. Presence is a liveness
signal, not a business mutation; maintenance mode must not mass-close
every pharmacy by 503ing their heartbeats.
"""
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_approved_pharmacist
from app.database.session import get_db
from app.models.user import User
from app.repositories.pharmacist_profile_repository import (
    PharmacistProfileRepository,
)
from app.schemas.open_services import (
    OpenStatusRead,
    OpenStatusUpdate,
    PresenceHeartbeatResponse,
)
from app.services.presence_service import PresenceService

router = APIRouter(prefix="/me", tags=["presence"])


@router.post("/presence/heartbeat", response_model=PresenceHeartbeatResponse)
def presence_heartbeat(
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> PresenceHeartbeatResponse:
    """Record a presence heartbeat. Idempotent — safe at 30s cadence."""
    profile = PresenceService(db).heartbeat(pharmacist)
    return PresenceHeartbeatResponse(
        is_open=profile.is_open, last_seen_at=profile.last_seen_at
    )


@router.post("/presence/offline", response_model=OpenStatusRead)
def presence_offline(
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> OpenStatusRead:
    """Best-effort immediate offline mark (tab-close beacon)."""
    profile = PresenceService(db).mark_offline(pharmacist)
    return OpenStatusRead(is_open=profile.is_open)


@router.get("/open-status", response_model=OpenStatusRead)
def get_open_status(
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> OpenStatusRead:
    """Read the manual open flag (effective OPEN additionally needs a
    fresh heartbeat — evaluated at listing time, not here)."""
    profile = PharmacistProfileRepository(db).get_by_user_id(str(pharmacist.id))
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Pharmacist profile not found.",
        )
    return OpenStatusRead(is_open=profile.is_open)


@router.put("/open-status", response_model=OpenStatusRead)
def set_open_status(
    body: OpenStatusUpdate,
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> OpenStatusRead:
    """Flip the manual open flag. Independent from presence: OPEN still
    requires a fresh heartbeat, evaluated at read time."""
    profile = PresenceService(db).set_open(pharmacist, is_open=body.is_open)
    return OpenStatusRead(is_open=profile.is_open)
