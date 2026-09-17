import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.database.session import get_db
from app.models.device_token import DEVICE_PLATFORMS
from app.models.user import User
from app.repositories.device_token_repository import DeviceTokenRepository
from app.schemas.devices import DeviceRead, DeviceRegister, DeviceUnregister

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/devices", tags=["devices"])


@router.get("", response_model=list[DeviceRead])
def list_devices(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[DeviceRead]:
    rows = DeviceTokenRepository(db).list_for_user(str(user.id))
    return [DeviceRead.model_validate(r) for r in rows]


@router.post("", response_model=DeviceRead, status_code=status.HTTP_201_CREATED)
def register_device(
    payload: DeviceRegister,
    request: Request,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> DeviceRead:
    """Register (or refresh) one native push destination for the caller.

    Idempotent on ``token``: re-registering the same FCM token / WNS URI
    (e.g. after reinstall or user switch on a shared device) moves the row
    to the latest user instead of duplicating it. A user may hold many
    rows — registering a new device never removes another.
    """
    platform = payload.platform.strip().lower()
    if platform not in DEVICE_PLATFORMS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Invalid platform. Expected one of: {sorted(DEVICE_PLATFORMS)}.",
        )
    token = payload.token.strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Invalid device token.",
        )
    _ = request  # reserved: user-agent capture if needed later
    repo = DeviceTokenRepository(db)
    row = repo.upsert(
        str(user.id), platform, token, payload.app_version.strip()
    )
    db.commit()
    logger.info(
        "native_push: device registered platform=%s token=...%s",
        platform,
        token[-8:],
    )
    return DeviceRead.model_validate(row)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def unregister_device(
    payload: DeviceUnregister,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Remove one of the caller's devices (logout, reinstall, revoke)."""
    repo = DeviceTokenRepository(db)
    removed = repo.delete_token_for_user(str(user.id), payload.token.strip())
    db.commit()
    if not removed:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Device not found.",
        )
    return None
