import re

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, require_not_under_maintenance_for_auth
from app.core.config import settings
from app.core.netutil import get_client_ip, hash_client_ip
from app.core.upload_validation import check_upload_size
from app.database.session import get_db
from app.models.user import User
from app.schemas.token import Token
from app.schemas.user import UserLogin, UserRead, UserRegister
from app.services.auth_service import AuthService
from app.services.pharmacist_registration_service import (
    PharmacistRegistrationService,
)
from app.services.refresh_token_service import RefreshTokenService
from app.services.upload_rate_limiter import (
    UploadRateLimiter,
    UploadRateLimitConfig,
)
from app.services.refresh_rate_limiter import RefreshRateLimiter

router = APIRouter(prefix="/auth", tags=["auth"])


_PHONE_REGEX = re.compile(r"^0\d{9}$")


def _set_refresh_cookie(
    response: Response, raw_token: str, *, persistent: bool = True
) -> None:
    """Set the HttpOnly refresh token cookie on the response.

    ``persistent=True`` (default) sets Max-Age so the session survives
    browser restarts (Remember-me ON). ``False`` omits Max-Age, making it
    a session cookie that dies with the browser (Remember-me OFF). The
    server-side session expiry is identical either way.
    """
    max_age = settings.REFRESH_TOKEN_EXPIRE_DAYS * 86400 if persistent else None
    secure = settings.REFRESH_COOKIE_SECURE and settings.ENVIRONMENT != "development"
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=raw_token,
        max_age=max_age,
        httponly=True,
        secure=secure,
        samesite=settings.REFRESH_COOKIE_SAMESITE,
        path=settings.REFRESH_COOKIE_PATH,
    )


def _clear_refresh_cookie(response: Response) -> None:
    """Clear the refresh token cookie."""
    response.delete_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        path=settings.REFRESH_COOKIE_PATH,
    )


@router.post(
    "/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: UserRegister,
    request: Request,
    db: Session = Depends(get_db),
    _: None = Depends(require_not_under_maintenance_for_auth),
) -> UserRead:
    # Rate limit registration per-IP and per-phone to prevent automated
    # account creation DoS (audit P0-2). Mirrors the pharmacist-registration
    # upload limiter pattern.
    UploadRateLimiter(db).enforce(
        UploadRateLimitConfig(
            kind="registration",
            limit=settings.REGISTRATION_RATE_LIMIT,
            window_seconds=settings.REGISTRATION_RATE_WINDOW_SECONDS,
        ),
        ip_hash=hash_client_ip(get_client_ip(request)),
        identifier=payload.phone,
    )
    user = AuthService(db).register_user(payload)
    return UserRead.model_validate(user)


@router.post(
    "/register/pharmacist",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
)
def register_pharmacist(
    request: Request,
    name: str = Form(..., max_length=100),
    phone: str = Form(..., min_length=7, max_length=32),
    password: str = Form(..., min_length=7, max_length=255),
    pharmacy_name: str = Form(..., max_length=200),
    pharmacy_address: str = Form(..., max_length=300),
    wilaya_codes: list[str] = Form(..., min_length=1),
    proof_document: UploadFile = File(...),
    db: Session = Depends(get_db),
    _: None = Depends(require_not_under_maintenance_for_auth),
) -> UserRead:
    if not _PHONE_REGEX.match(phone or ""):
        from fastapi import HTTPException

        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid phone number is required.",
        )
    check_upload_size(request, proof_document)
    UploadRateLimiter(db).enforce(
        UploadRateLimitConfig(
            kind="pharmacist_registration",
            limit=settings.PHARMACIST_REG_UPLOAD_RATE_LIMIT,
            window_seconds=settings.PHARMACIST_REG_UPLOAD_WINDOW_SECONDS,
        ),
        ip_hash=hash_client_ip(get_client_ip(request)),
        identifier=phone,
    )
    user = PharmacistRegistrationService(db).register_pharmacist(
        name=name,
        phone=phone,
        password=password,
        pharmacy_name=pharmacy_name,
        pharmacy_address=pharmacy_address,
        wilaya_codes=wilaya_codes,
        proof_document=proof_document,
    )
    return UserRead.model_validate(user)


@router.post("/login", response_model=Token)
def login(
    credentials: UserLogin,
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    _: None = Depends(require_not_under_maintenance_for_auth),
) -> Token:
    service = AuthService(db)
    user = service.authenticate_user(
        credentials.phone,
        credentials.password,
        client_ip=get_client_ip(request),
    )
    access_token = service.create_access_token(user)

    refresh_svc = RefreshTokenService(db)
    # P2-2 fix: truncate the user-agent to fit the column. The DB column
    # is String(512) — Postgres truncates with `value too long for type
    # character varying(512)` on INSERT, returning a 500 to the client.
    # SQLite silently truncates, masking the bug in tests. A 512-char
    # UA is far longer than any real UA string; truncating has zero
    # security impact.
    ua = (request.headers.get("user-agent") or "")[:512]
    raw_refresh, _ = refresh_svc.issue_session(user, user_agent=ua)
    _set_refresh_cookie(response, raw_refresh, persistent=credentials.remember)
    db.commit()

    return Token(access_token=access_token, token_type="bearer")


@router.post("/login/oauth", response_model=Token, include_in_schema=False)
def login_oauth(
    request: Request,
    response: Response,
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
    _: None = Depends(require_not_under_maintenance_for_auth),
) -> Token:
    service = AuthService(db)
    user = service.authenticate_user(
        form.username,
        form.password,
        client_ip=get_client_ip(request),
    )
    access_token = service.create_access_token(user)

    refresh_svc = RefreshTokenService(db)
    ua = (request.headers.get("user-agent") or "")[:512]
    raw_refresh, _ = refresh_svc.issue_session(user, user_agent=ua)
    _set_refresh_cookie(response, raw_refresh)
    db.commit()

    return Token(access_token=access_token, token_type="bearer")


@router.post("/refresh", response_model=Token)
def refresh(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    _: None = Depends(require_not_under_maintenance_for_auth),
) -> Token:
    """Exchange a refresh token (from HttpOnly cookie) for a new access token.

    Rotates the refresh token: the old one is revoked and a new one is issued.
    On success, sets a fresh HttpOnly cookie with the new refresh token.
    """
    raw_token = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No refresh token provided",
        )

    # Rate-limit check (H3): keyed by hashed IP before any DB work.
    ip_hash = hash_client_ip(get_client_ip(request))
    if ip_hash is not None:
        RefreshRateLimiter.check(ip_hash)

    refresh_svc = RefreshTokenService(db)
    ua = (request.headers.get("user-agent") or "")[:512]
    try:
        access_token, _user, raw_new = refresh_svc.refresh_access_token(
            raw_token, user_agent=ua
        )
    except HTTPException:
        _clear_refresh_cookie(response)
        raise

    _set_refresh_cookie(response, raw_new)
    db.commit()

    return Token(access_token=access_token, token_type="bearer")


@router.get("/me", response_model=UserRead)
def get_me(
    user: User = Depends(get_current_user),
) -> UserRead:
    """Return the current authenticated user (used by the frontend bootstrap)."""
    return UserRead.model_validate(user)


@router.post("/logout", status_code=status.HTTP_200_OK)
def logout(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    """Revoke the current refresh session and clear the cookie.

    The owner check on the refresh session is defense-in-depth (the cookie
    is HttpOnly). If the caller presents a valid access token but a refresh
    cookie that belongs to a different user, the session is NOT revoked and
    a 403 is returned.
    """
    raw_token = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if raw_token:
        ok = RefreshTokenService(db).revoke_session(raw_token, user.id)
        if not ok:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Cannot revoke this session.",
            )
    _clear_refresh_cookie(response)
    db.commit()
    return {"detail": "Logged out."}


@router.post("/logout-all", status_code=status.HTTP_200_OK)
def logout_all(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    """Invalidate every outstanding access token and all refresh sessions."""
    AuthService(db).invalidate_user_tokens(user)
    RefreshTokenService(db).revoke_all_for_user(user.id)
    _clear_refresh_cookie(response)
    db.commit()
    return {"detail": "All sessions invalidated."}
