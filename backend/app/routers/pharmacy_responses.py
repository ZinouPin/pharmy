from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.deps import get_current_approved_pharmacist, get_current_patient, require_patient_write, require_pharmacist_write
from app.api.http_cache import check_304, tag_response
from app.database.session import get_db
from app.models.user import User
from app.schemas.medication_request import MedicationRequestRead
from app.schemas.pharmacy_response import (
    AcceptResponseResult,
    PharmacyResponseCreate,
    PharmacyResponseRead,
)
from app.services.medication_request_service import MedicationRequestService
from app.services.pharmacy_response_service import PharmacyResponseService

router = APIRouter(prefix="/responses", tags=["pharmacy-responses"])


@router.get(
    "/history",
    response_model=list[MedicationRequestRead],
)
def list_response_history(
    request: Request,
    response: Response,
    skip: int = Query(0, ge=0, description="Number of results to skip"),
    limit: int = Query(100, ge=1, le=100, description="Maximum number of results to return"),
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> list[MedicationRequestRead]:
    """Pharmacist history: medication requests this pharmacist responded to,
    regardless of request status, newest first."""
    items = MedicationRequestService(db).get_pharmacist_history(pharmacist, skip=skip, limit=limit)
    if cached := check_304(request, items):
        return cached
    tag_response(response, items)
    return [MedicationRequestRead.model_validate(r) for r in items]


@router.post(
    "/{request_id}",
    response_model=PharmacyResponseRead,
    status_code=201,
)
def respond_to_request(
    request_id: str,
    payload: PharmacyResponseCreate,
    db: Session = Depends(get_db),
    pharmacist: User = Depends(require_pharmacist_write),
) -> PharmacyResponseRead:
    """Respond to a medication request (approved pharmacist only)."""
    response = PharmacyResponseService(db).respond_to_request(
        request_id=request_id,
        pharmacist=pharmacist,
        response_status=payload.response_status,
    )
    return PharmacyResponseRead.model_validate(response)


@router.get(
    "/request/{request_id}",
    response_model=list[PharmacyResponseRead],
)
def list_request_responses(
    request_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> list[PharmacyResponseRead]:
    """List all pharmacy responses for a medication request (patient/owner only)."""
    items = PharmacyResponseService(db).list_request_responses(request_id, patient)
    return [PharmacyResponseRead.model_validate(r) for r in items]


@router.post(
    "/by-request/{request_id}/cancel-my-response",
    response_model=PharmacyResponseRead,
)
def cancel_my_response(
    request_id: str,
    db: Session = Depends(get_db),
    pharmacist: User = Depends(require_pharmacist_write),
) -> PharmacyResponseRead:
    """Pharmacist withdraws their response after the patient accepted them.

    Phase 17 — only valid while the request is in ``pending_fulfillment`` AND
    the caller is the responding pharmacist (i.e. their response id matches
    ``accepted_response_id``). After cancellation the request returns to
    ``active`` so other pharmacies can respond; the patient is notified.
    """
    return PharmacyResponseService(db).cancel_my_response(request_id, pharmacist)


@router.get(
    "/by-request/{request_id}/mine",
    response_model=PharmacyResponseRead | None,
    responses={
        200: {
            "description": "The pharmacist's own response (or null if not responded)",
            "content": {
                "application/json": {
                    "schema": {"oneOf": [
                        {"$ref": "#/components/schemas/PharmacyResponseRead"},
                        {"type": "null"},
                    ]}
                }
            },
        }
    },
)
def get_my_response(
    request_id: str,
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> PharmacyResponseRead | None:
    """Return the authenticated pharmacist's own response to a request.

    Phase 17 — the pharmacist detail page needs to know ``response_id`` (to
    compare against ``accepted_response_id``) and ``response_status`` (to
    render the right UI state). This endpoint is the single source of truth;
    the React Query cache only seeds it after a same-session POST, so a hard
    reload otherwise leaves the page blind. Returns ``null`` when the
    pharmacist has not responded to this request.
    """
    response = PharmacyResponseService(db).get_my_response(request_id, pharmacist)
    if response is None:
        return None
    return PharmacyResponseRead.model_validate(response)


@router.post(
    "/{response_id}/accept",
    response_model=AcceptResponseResult,
)
def accept_response(
    response_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(require_patient_write),
) -> AcceptResponseResult:
    """Accept a pharmacy response (patient only).

    Phase 17 — sets the request to ``pending_fulfillment``. The responding
    pharmacist must call ``POST /requests/{id}/confirm-fulfillment`` to mark
    the request fulfilled.
    """
    return PharmacyResponseService(db).accept_response(response_id, patient)


@router.post(
    "/{response_id}/cancel-acceptance",
    response_model=AcceptResponseResult,
)
def cancel_acceptance(
    response_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(require_patient_write),
) -> AcceptResponseResult:
    """Cancel a pending acceptance (patient only).

    Phase 17 — rolls the request from ``pending_fulfillment`` back to
    ``active`` and clears ``accepted_response_id``. Only valid while the
    request is still in ``pending_fulfillment``.
    """
    # Look up the request id from the response so we can hand the medication
    # service the right handle (it owns the lifecycle of medication_requests).
    response = PharmacyResponseService(db).repo.get_by_id(response_id)
    if response is None:
        from fastapi import HTTPException, status as http_status

        raise HTTPException(
            status_code=http_status.HTTP_404_NOT_FOUND,
            detail="Response not found",
        )
    return PharmacyResponseService(db).cancel_acceptance(
        str(response.request_id), patient
    )
