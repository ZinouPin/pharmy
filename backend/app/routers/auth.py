import re

from fastapi import APIRouter, Depends, File, Form, Request, UploadFile, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.netutil import get_client_ip, hash_client_ip
from app.database.session import get_db
from app.models.user import User
from app.schemas.token import Token
from app.schemas.user import UserLogin, UserRead, UserRegister
from app.services.auth_service import AuthService
from app.services.pharmacist_registration_service import (
    PharmacistRegistrationService,
)
from app.services.upload_rate_limiter import (
    UploadRateLimiter,
    UploadRateLimitConfig,
)

router = APIRouter(prefix="/auth", tags=["auth"])


_PHONE_REGEX = re.compile(r"^0\d{9}$")


@router.post(
    "/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
)
def register(
    payload: UserRegister,
    db: Session = Depends(get_db),
) -> UserRead:
    user = AuthService(db).register_user(payload)
    return UserRead.model_validate(user)


@router.post(
    "/register/pharmacist",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
)
def register_pharmacist(
    request: Request,
    name: str = Form(...),
    phone: str = Form(..., min_length=7, max_length=32),
    password: str = Form(..., min_length=8, max_length=255),
    pharmacy_name: str = Form(...),
    pharmacy_address: str = Form(...),
    # ``wilaya_codes`` is sent as repeated ``wilaya_codes`` form fields (one
    # per code). FastAPI collects them into a list automatically. We require
    # at least one; the service layer re-validates the codes against the
    # canonical Algeria list.
    wilaya_codes: list[str] = Form(..., min_length=1),
    proof_document: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> UserRead:
    """Register a pharmacist with proof document (multipart/form-data).

    Objective 3 — creates the User (status=pending) AND PharmacistProfile in
    one transaction, so the pharmacist appears in the admin pending queue and
    can be approved end-to-end.

    Phone is the login key. Regex is re-validated as defence-in-depth in case
    the Form parser is bypassed.

    F7.1 Part 3 — the anonymous document upload is rate-limited per hashed IP
    and per submitted phone BEFORE the file is touched, so an attacker cannot
    exhaust disk by repeatedly POSTing large proof documents. Returns 429 +
    ``Retry-After`` when the limit is exceeded.
    """
    if not _PHONE_REGEX.match(phone or ""):
        from fastapi import HTTPException

        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid phone number is required.",
        )
    # Rate-limit the anonymous upload (per hashed-IP and per submitted phone).
    # Raw IP is never stored — only the salted hash (see hash_client_ip).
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
    db: Session = Depends(get_db),
) -> Token:
    service = AuthService(db)
    user = service.authenticate_user(
        credentials.phone,
        credentials.password,
        client_ip=get_client_ip(request),
    )
    access_token = service.create_access_token(user)
    return Token(access_token=access_token, token_type="bearer")


# OAuth2 password flow variant for Swagger UI "Authorize" button.
# Shares validation logic with the JSON /login endpoint above. The OAuth2 spec
# names the user-identifier field ``username``; we bind it to the new phone
# login key. The Swagger UI label is overridden client-side.
@router.post("/login/oauth", response_model=Token, include_in_schema=False)
def login_oauth(
    request: Request,
    form: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
) -> Token:
    service = AuthService(db)
    user = service.authenticate_user(
        form.username,
        form.password,
        client_ip=get_client_ip(request),
    )
    access_token = service.create_access_token(user)
    return Token(access_token=access_token, token_type="bearer")


@router.post("/logout-all", status_code=status.HTTP_200_OK)
def logout_all(
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> dict:
    """Invalidate every outstanding access token for the current user.

    Objective 6 — bumps ``users.token_version``; any previously issued JWT
    (whose embedded ``ver`` is now stale) is rejected on the next request by
    get_current_user.
    """
    AuthService(db).invalidate_user_tokens(user)
    return {"detail": "All sessions invalidated."}
