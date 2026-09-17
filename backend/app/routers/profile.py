"""Self-service profile endpoints (wilaya preferences).

Scoped to the current user via ``/me/...`` and returning ONLY the
wilaya-related fields. Identity (name/phone/status) still flows through
the existing auth bootstrap; these endpoints exist so patients and
pharmacists can save their default wilaya(s) once and have the app use
that default everywhere (patient: preselected on the create-request
form; pharmacist: the server-side feed filter).

Validation of the codes themselves is delegated to the shared helpers
in :mod:`app.core.algeria` so there is exactly one source of truth for
"what is a valid wilaya code".
"""
from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_approved_pharmacist,
    get_current_patient,
    require_patient_write,
    require_pharmacist_write,
)
from app.core.algeria import (
    codes_to_csv,
    csv_to_codes,
    is_valid_wilaya_code,
    normalise_wilaya_codes,
)
from app.database.session import get_db
from app.models.user import User
from app.repositories.pharmacist_profile_repository import (
    PharmacistProfileRepository,
)
from app.repositories.user_repository import UserRepository
from app.schemas.profile import (
    PatientProfileRead,
    PatientProfileUpdate,
    PharmacistProfileRead,
    PharmacistProfileUpdate,
)

router = APIRouter(prefix="/me", tags=["profile"])

# Mirror the pharmacist registration bound. Imported lazily to avoid a
# service-layer import cycle at router registration time.
_WILAYA_CODES_MAX = 30

# Profile data is user-specific; it must never be cached like the public
# wilaya list. Sent on every response.
_NO_STORE = {"Cache-Control": "no-store"}


# -----------------------------------------------------------------------
# Patient
# -----------------------------------------------------------------------
@router.get("/patient-profile")
def get_patient_profile(
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> JSONResponse:
    """Return the patient's saved default wilaya (or ``null``)."""
    # Reload from DB — the auth dependency may return a cached/transient
    # User (Redis auth-info cache) whose ``default_wilaya_code`` is always
    # None (the cached dict carries only token_version/status/role/phone/
    # name, never the profile fields). Reading the cached object here made
    # every cache hit return "not set" right after a successful save.
    # Same defensive reload as the PUT below.
    repo = UserRepository(db)
    db_user = repo.get_by_id(str(patient.id))
    if db_user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )
    payload = PatientProfileRead(
        default_wilaya_code=db_user.default_wilaya_code
    ).model_dump()
    return JSONResponse(content=payload, headers=_NO_STORE)


@router.put("/patient-profile")
def update_patient_profile(
    body: PatientProfileUpdate,
    db: Session = Depends(get_db),
    patient: User = Depends(require_patient_write),
) -> JSONResponse:
    """Set or clear the patient's default wilaya.

    A valid 2-digit code sets the preference; ``null`` (omitted field)
    clears it, restoring the "no default" behaviour.
    """
    code = body.default_wilaya_code
    if code is not None and not is_valid_wilaya_code(code):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Unknown wilaya code: {code!r}",
        )
    # Reload from DB to get a SQLAlchemy-tracked entity (the auth dependency
    # may return a cached/transient User when Redis is enabled).
    repo = UserRepository(db)
    db_user = repo.get_by_id(str(patient.id))
    if db_user is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )
    db_user.default_wilaya_code = code
    db.commit()
    payload = PatientProfileRead(
        default_wilaya_code=db_user.default_wilaya_code
    ).model_dump()
    return JSONResponse(content=payload, headers=_NO_STORE)


# -----------------------------------------------------------------------
# Pharmacist
# -----------------------------------------------------------------------
@router.get("/pharmacist-profile")
def get_pharmacist_profile(
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> JSONResponse:
    """Return the pharmacist's targeted wilayas + pharmacy address."""
    profile = PharmacistProfileRepository(db).get_by_user_id(
        str(pharmacist.id)
    )
    codes = csv_to_codes(profile.wilaya_codes) if profile else []
    address = profile.pharmacy_address if profile else ""
    payload = PharmacistProfileRead(
        wilaya_codes=codes, pharmacy_address=address
    ).model_dump()
    return JSONResponse(content=payload, headers=_NO_STORE)


@router.put("/pharmacist-profile")
def update_pharmacist_profile(
    body: PharmacistProfileUpdate,
    db: Session = Depends(get_db),
    pharmacist: User = Depends(require_pharmacist_write),
) -> JSONResponse:
    """Replace the pharmacist's targeted wilaya set AND pharmacy address.

    Both fields are required (PUT = full state). The same bounds used at
    registration live here as a defensive check so the endpoint cannot be
    used to bypass the registration validation:

    * ``wilaya_codes``: ≥1 and ≤30.
    * ``pharmacy_address``: already validated by the Pydantic schema
      (1-300 chars, stripped). The Pydantic validator raises 422
      automatically on empty / whitespace-only / over-300; this handler
      only re-checks the wilaya bounds.

    The new address takes effect immediately: existing YES-response
    payloads (patient surface) and the navigation-perk Google Maps URL
    read the column at request time, so no backfill is required.
    """
    if not body.wilaya_codes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="At least one wilaya is required.",
        )
    if len(body.wilaya_codes) > _WILAYA_CODES_MAX:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"At most {_WILAYA_CODES_MAX} wilayas allowed.",
        )
    try:
        normalised = normalise_wilaya_codes(list(body.wilaya_codes))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc

    repo = PharmacistProfileRepository(db)
    profile = repo.get_by_user_id(str(pharmacist.id))
    if profile is None:
        # Defensive: an approved pharmacist without a profile row is a data
        # integrity issue. 424 (not the client's fault) is more accurate than
        # a silent 200, but we keep parity with the rest of the codebase and
        # surface a 404 with a clear message.
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Pharmacist profile not found.",
        )
    profile.wilaya_codes = codes_to_csv(normalised)
    profile.pharmacy_address = body.pharmacy_address
    repo.update(profile)
    db.commit()
    payload = PharmacistProfileRead(
        wilaya_codes=csv_to_codes(profile.wilaya_codes),
        pharmacy_address=profile.pharmacy_address,
    ).model_dump()
    return JSONResponse(content=payload, headers=_NO_STORE)
