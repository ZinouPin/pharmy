import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.webpush import vapid_public_key, webpush_enabled
from app.database.session import get_db
from app.models.user import User
from app.repositories.push_subscription_repository import (
    PushSubscriptionRepository,
)
from app.schemas.push import (
    PushSubscriptionCreate,
    PushSubscriptionDelete,
    PushSubscriptionRead,
    VapidPublicKeyRead,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/push", tags=["push"])


def _require_webpush() -> None:
    if not webpush_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Web Push is not configured.",
        )


@router.get("/vapid-key", response_model=VapidPublicKeyRead)
def get_vapid_key() -> VapidPublicKeyRead:
    """Return the VAPID *public* key so browsers can subscribe.

    Public endpoint (no auth): the key is public by design. Returns 503
    when Web Push is not configured so clients skip subscribing.
    """
    _require_webpush()
    return VapidPublicKeyRead(public_key=vapid_public_key())


@router.get("/subscriptions", response_model=list[PushSubscriptionRead])
def list_subscriptions(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[PushSubscriptionRead]:
    _require_webpush()
    rows = PushSubscriptionRepository(db).list_for_user(str(user.id))
    return [PushSubscriptionRead.model_validate(r) for r in rows]


@router.post(
    "/subscriptions",
    response_model=PushSubscriptionRead,
    status_code=status.HTTP_201_CREATED,
)
def subscribe(
    payload: PushSubscriptionCreate,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> PushSubscriptionRead:
    """Create (or refresh) one push subscription for the caller.

    Idempotent on ``endpoint``: re-subscribing the same browser endpoint
    refreshes keys/ownership instead of duplicating the row. The endpoint
    must be an https: push-service URL (browsers only ever emit those).
    """
    _require_webpush()
    endpoint = payload.endpoint.strip()
    if not (endpoint.startswith("https://") and len(endpoint) <= 2048):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid push endpoint.",
        )
    user_agent = (payload.user_agent or request.headers.get("user-agent", ""))[:512]
    repo = PushSubscriptionRepository(db)
    row = repo.upsert(
        str(user.id),
        endpoint,
        payload.keys.p256dh.strip(),
        payload.keys.auth.strip(),
        user_agent,
    )
    db.commit()
    logger.info("webpush: subscription created endpoint=...%s", endpoint[-8:])
    return PushSubscriptionRead.model_validate(row)


@router.delete("/subscriptions", status_code=status.HTTP_204_NO_CONTENT)
def unsubscribe(
    payload: PushSubscriptionDelete,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Remove one of the caller's subscriptions (e.g. on permission revoke)."""
    _require_webpush()
    repo = PushSubscriptionRepository(db)
    removed = repo.delete_by_endpoint_for_user(str(user.id), payload.endpoint.strip())
    db.commit()
    if not removed:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Subscription not found.",
        )
    return None
