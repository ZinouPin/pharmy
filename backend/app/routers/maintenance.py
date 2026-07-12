import secrets

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.core.config import settings
from app.database.session import get_db
from app.services.request_expiration_service import RequestExpirationService

router = APIRouter(prefix="/maintenance", tags=["maintenance"])


class ExpireRequestsResult(BaseModel):
    expired_requests: int


def _verify_maintenance_secret(x_maintenance_secret: str | None) -> None:
    """Require a matching X-Maintenance-Secret header.

    Disabled by default: when MAINTENANCE_SECRET is empty, the endpoint always
    returns 403 (safe for production). Set the secret only in dev/staging to
    permit manual triggers.
    """
    expected = settings.MAINTENANCE_SECRET
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Maintenance endpoints are disabled (MAINTENANCE_SECRET not set).",
        )
    if not x_maintenance_secret or not secrets.compare_digest(
        x_maintenance_secret, expected
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid maintenance secret.",
        )


@router.post("/expire-requests", response_model=ExpireRequestsResult)
def expire_requests(
    db: Session = Depends(get_db),
    x_maintenance_secret: str | None = Header(default=None),
) -> ExpireRequestsResult:
    """Manually trigger request expiration (dev/staging only)."""
    _verify_maintenance_secret(x_maintenance_secret)
    count = RequestExpirationService(db).expire_requests()
    return ExpireRequestsResult(expired_requests=count)
