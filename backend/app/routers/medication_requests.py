from datetime import datetime

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_approved_pharmacist,
    get_current_patient,
    get_current_user,
    require_not_under_maintenance,
    require_patient_write,
    require_pharmacist_write,
)
from app.core.upload_validation import check_upload_size
from app.database.session import get_db
from app.models.user import User
from app.schemas.medication_request import (
    MedicationRequestPublicItem,
    MedicationRequestRead,
    PaginatedMedicationRequests,
)
from app.schemas.pharmacy_response import (
    PharmacyResponseCreate,
    PharmacyResponseRead,
)
from app.services.medication_request_service import MedicationRequestService
from app.services.pharmacy_response_service import PharmacyResponseService
from app.types import REQUEST_TYPES

router = APIRouter(prefix="/requests", tags=["medication-requests"])


class FulfillRequest(BaseModel):
    response_id: str


@router.post("", response_model=MedicationRequestRead, status_code=201)
def create_request(
    request: Request,
    image: UploadFile = File(...),
    description: str | None = Form(None),
    with_chifa: bool = Form(False),
    # ``prescription_mode`` is the patient's choice between
    # "full" (photo only) and "specific" (typed medication name). Optional
    # for backward compatibility — the frontend always sends it on new
    # submissions, but legacy callers that omit it are accepted (and the
    # frontend infers the mode from the description for those rows).
    prescription_mode: str | None = Form(None),
    # ``manual_review`` — when the client-side redaction entered manual mode
    # (OCR found no PII zones, the user drew boxes), the request must go
    # through admin moderation before it's visible to pharmacists. Default
    # is False so auto-redacted requests (zones detected) go directly live.
    # Only meaningful for prescription requests; the service ignores it
    # for medication requests (no manual review exists in that flow).
    manual_review: bool = Form(False),
    # ``request_type`` — the patient's choice between "prescription" (the
    # existing flow) and "medication" (a photo of an actual medication
    # product, validated by a server-side AI call). Default is
    # "prescription" so legacy callers (and the existing frontend
    # before this feature ships) keep working unchanged. The Medication
    # tab on the create page always sends "medication" explicitly.
    request_type: str = Form("prescription"),
    # ``wilaya_codes`` arrives as repeated form fields. FastAPI collects
    # them into a list; the service layer enforces at least one code and
    # validates each against the canonical Algeria list.
    wilaya_codes: list[str] = Form(..., min_length=1),
    db: Session = Depends(get_db),
    patient: User = Depends(require_patient_write),
) -> MedicationRequestRead:
    """Create a medication request (patient only). Multipart/form-data."""
    check_upload_size(request, image)
    # Validate the mode early so callers get a clean 422 instead of a
    # server-side error during persistence. NULL is allowed (legacy path).
    if prescription_mode is not None and prescription_mode not in {"full", "specific"}:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="prescription_mode must be 'full' or 'specific'.",
        )
    # Same defensive check for the new request_type discriminator. The
    # service layer re-validates; failing here is friendlier (the body
    # parser will not have already burned the multipart parse).
    if request_type not in REQUEST_TYPES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="request_type must be 'prescription' or 'medication'.",
        )
    request = MedicationRequestService(db).create_request(
        patient=patient,
        image=image,
        description=description,
        with_chifa=with_chifa,
        prescription_mode=prescription_mode,
        manual_review=manual_review,
        request_type=request_type,  # type: ignore[arg-type]
        wilaya_codes=wilaya_codes,
    )
    return MedicationRequestRead.model_validate(request)


@router.get("", response_model=PaginatedMedicationRequests)
def list_requests_feed(
    page: int = Query(1, ge=1),
    page_size: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> PaginatedMedicationRequests:
    """Patient Request Feed: browse active medication requests (approved pharmacist only).

    Excludes patient information and raw image paths; images are reachable only
    via the per-request /requests/{id}/image endpoint.
    """
    return MedicationRequestService(db).list_active_requests(
        page=page, page_size=page_size
    )


@router.get("/me", response_model=list[MedicationRequestRead])
def list_my_requests(
    response: Response,
    skip: int = Query(0, ge=0, description="Number of results to skip"),
    limit: int = Query(100, ge=1, le=100, description="Maximum number of results to return"),
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> list[MedicationRequestRead]:
    """List the authenticated patient's medication requests.

    Each item carries a `response_count` (live COUNT(*) over
    `pharmacy_responses`, batched in one query — no N+1) so the
    frontend can render the "X responses" pill on each list card
    without a per-row fetch.
    """
    # Cache-Control: no-store — the ETag fingerprint excludes the `status`
    # column (and status-affecting fields), so a confirm_fulfillment /
    # undo_fulfillment changes the row's state without changing the ETag.
    # Without this header the browser would serve a stale 304 body to
    # React Query and the patient's list page would show the request in
    # the wrong tab. See AGENTS.md "ETag-safe patient list endpoints".
    response.headers["Cache-Control"] = "no-store"
    return MedicationRequestService(db).list_for_patient(
        patient, skip=skip, limit=limit
    )


@router.get("/active", response_model=list[MedicationRequestPublicItem])
def list_active_requests(
    skip: int = Query(0, ge=0, description="Number of results to skip"),
    limit: int = Query(100, ge=1, le=100, description="Maximum number of results to return"),
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> list[MedicationRequestPublicItem]:
    """List active, non-expired requests (approved pharmacist only).

    Returns the privacy-safe MedicationRequestPublicItem with the patient
    identity the pharmacy needs to act (name + email). The phone number is
    included ONLY when the pharmacist holds the ``phone_perk_granted`` flag
    on their profile — that flag is read from the database at request time,
    never from cache, so a recent grant/revocation takes effect immediately.

    Never returns the raw patient_id or image_path.
    """
    return MedicationRequestService(db).list_active(
        viewer=pharmacist, skip=skip, limit=limit
    )


@router.get("/search", response_model=list[MedicationRequestPublicItem])
def search_requests(
    search: str | None = Query(None, description="Case-insensitive search on description"),
    status: str | None = Query(None, description="Filter by status: active, fulfilled, expired, cancelled"),
    created_after: datetime | None = Query(None, description="Return requests created on or after this timestamp"),
    created_before: datetime | None = Query(None, description="Return requests created on or before this timestamp"),
    request_type: str | None = Query(
        None,
        description=(
            "Filter by request type: 'prescription' or 'medication'. "
            "Omit to return both types."
        ),
    ),
    limit: int = Query(100, ge=1, le=100, description="Maximum number of results to return"),
    offset: int = Query(0, ge=0, description="Number of results to skip for pagination"),
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> list[MedicationRequestPublicItem]:
    """Search and filter medication requests (approved pharmacist only).

    By default, only returns active requests. Use the `status` parameter to
    filter by a specific status. Combines with other filters.

    Returns the privacy-safe MedicationRequestPublicItem (no patient_id or raw
    image_path), consistent with the request feed. The `limit` is capped at 100
    to match the feed endpoint.
    """
    return MedicationRequestService(db).search_requests(
        viewer=pharmacist,
        search=search,
        status_filter=status,
        created_after=created_after,
        created_before=created_before,
        request_type=request_type,
        limit=limit,
        offset=offset,
    )


@router.get("/history", response_model=list[MedicationRequestRead])
def list_request_history(
    response: Response,
    skip: int = Query(0, ge=0, description="Number of results to skip"),
    limit: int = Query(100, ge=1, le=100, description="Maximum number of results to return"),
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> list[MedicationRequestRead]:
    """Patient history: fulfilled / expired / cancelled requests, newest first.

    Each item carries `response_count` for the same reason as `/me`.
    """
    response.headers["Cache-Control"] = "no-store"
    return MedicationRequestService(db).get_patient_history(
        patient, skip=skip, limit=limit
    )


@router.get("/{request_id}", response_model=MedicationRequestRead)
def get_request(
    request_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> MedicationRequestRead:
    """Get a medication request by ID (patient only, owner only).

    Includes `response_count` so the detail page can show "Responses (N)"
    without a follow-up query.
    """
    return MedicationRequestService(db).get_for_patient(request_id, patient)


@router.post(
    "/{request_id}/confirm-fulfillment",
    response_model=MedicationRequestRead,
)
def confirm_request_fulfillment(
    request_id: str,
    db: Session = Depends(get_db),
    actor: User = Depends(require_not_under_maintenance),
) -> MedicationRequestRead:
    """Responding pharmacist OR owning patient confirms a request is
    fulfilled (Phase 17, extended for the patient-fulfilled loop).

    Either the pharmacist whose response is ``accepted_response_id`` OR
    the patient who owns the request may call this; any other caller
    (even another approved pharmacist) gets 403. The request must
    currently be in ``pending_fulfillment``; any other status returns 409
    with a specific message. Capped at 2 confirm cycles — the 3rd attempt
    also returns 409 with a different message.

    Transitions ``pending_fulfillment`` → ``fulfilled`` and stamps
    ``fulfilled_at`` + ``fulfilled_by_response_id`` + bumps
    ``fulfillment_cycles``.
    """
    request = MedicationRequestService(db).confirm_fulfillment(
        request_id=request_id,
        actor=actor,
    )
    return MedicationRequestRead.model_validate(request)


@router.post(
    "/{request_id}/undo-fulfillment",
    response_model=MedicationRequestRead,
)
def undo_request_fulfillment(
    request_id: str,
    db: Session = Depends(get_db),
    actor: User = Depends(require_not_under_maintenance),
) -> MedicationRequestRead:
    """Either party re-opens a fulfilled request.

    The responding pharmacist OR the owning patient may call this; any
    other caller (even another approved pharmacist) gets 403. The
    request must currently be in ``fulfilled``; any other status returns
    409 with a specific message.

    Transitions ``fulfilled`` → ``active`` and clears ``accepted_response_id``,
    ``fulfilled_at`` and ``fulfilled_by_response_id``. The cycle counter is
    preserved so a request that has been confirmed twice cannot be
    re-confirmed a third time. The OTHER party (not the actor) receives a
    ``fulfillment_reversed`` notification.
    """
    request = MedicationRequestService(db).undo_fulfillment(
        request_id=request_id,
        actor=actor,
    )
    return MedicationRequestRead.model_validate(request)


@router.post("/{request_id}/extend", response_model=MedicationRequestRead)
def extend_request(
    request_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(require_patient_write),
) -> MedicationRequestRead:
    """Extend a medication request by 24 hours (patient only, once). Revives expired requests."""
    request = MedicationRequestService(db).extend_request(
        request_id=request_id,
        patient=patient,
    )
    return MedicationRequestRead.model_validate(request)


@router.delete("/{request_id}", status_code=204)
def delete_request(
    request_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(require_patient_write),
):
    """Delete a medication request (patient only, owner only).

    Permanently removes the request and — via ON DELETE CASCADE — every
    pharmacy response on it. Only the owner may delete, and fulfilled requests
    are locked (they represent a completed transaction). The deletion is
    audit-logged before the row is removed.
    """
    MedicationRequestService(db).delete_request(request_id=request_id, patient=patient)
    return None


@router.post(
    "/{request_id}/responses",
    response_model=PharmacyResponseRead,
    status_code=201,
)
def submit_response(
    request_id: str,
    payload: PharmacyResponseCreate,
    db: Session = Depends(get_db),
    pharmacist: User = Depends(require_pharmacist_write),
) -> PharmacyResponseRead:
    """Submit a pharmacist response to a medication request (approved pharmacist only)."""
    response = PharmacyResponseService(db).respond_to_request(
        request_id=request_id,
        pharmacist=pharmacist,
        response_status=payload.response_status,
    )
    return PharmacyResponseRead.model_validate(response)


@router.get("/{request_id}/image")
def get_request_image(
    request_id: str,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Serve the medication request image (owner patient OR approved pharmacist).

    Returns 410 Gone with ``X-Error-Code: image_expired`` when the file has
    been auto-deleted by the retention sweep (Phase F9.2). The DB row is
    preserved; the 410 branch tells the client "this request is still here,
    but the photo is gone" without leaking any other state.

    Traversal / escape attempts in the persisted path yield 404 (not 410)
    so the privacy boundary wins over the retention branch.
    """
    from fastapi.responses import JSONResponse

    from app.core.storage import get_storage

    key = MedicationRequestService(db).get_request_image_key(request_id, user)
    # Defence in depth: if the persisted key looks like a traversal attempt
    # (e.g. ``../../etc/passwd``) we return 404 BEFORE checking storage so
    # the response shape matches the pre-F9.2 security tests. The storage
    # layer also rejects escapes, but treating them uniformly here means
    # a tampered DB row can never surface as a 410 (which would reveal
    # "this request exists, the file is just gone" to an in-scope caller
    # who shouldn't be able to distinguish the two).
    if ".." in key or key.startswith("/") or "\\" in key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Image file not found.",
        )
    storage = get_storage()
    if not storage.exists(key):
        # Authorization already passed (the service raised 404 for
        # out-of-scope callers). If the row's image_path points at a file
        # that no longer exists, the retention sweep removed it.
        return JSONResponse(
            status_code=status.HTTP_410_GONE,
            content={"detail": "This prescription photo was auto-deleted after the retention window."},
            headers={"X-Error-Code": "image_expired"},
        )
    abs_path = storage.absolute_path(key)
    if abs_path is not None:
        # LocalStorage: serve the file directly (no tempfile, zero-copy).
        return FileResponse(abs_path)
    # Remote backend (S3 / R2 / MinIO): stream via a tempfile that's
    # unlinked after the response is sent.
    from app.core.storage import open_to_tempfile

    tmp_path, cleanup = open_to_tempfile(key)
    return FileResponse(tmp_path, background=cleanup)
