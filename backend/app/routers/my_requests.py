from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_patient
from app.database.session import get_db
from app.models.user import User
from app.schemas.pharmacy_response import PatientRequestResponses
from app.services.pharmacy_response_service import PharmacyResponseService

router = APIRouter(prefix="/my-requests", tags=["my-requests"])


@router.get(
    "/{request_id}/responses",
    response_model=PatientRequestResponses,
)
def view_my_request_responses(
    request_id: str,
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> PatientRequestResponses:
    """View all pharmacist responses for one of the patient's medication requests.

    Returns 404 whether the request does not exist or belongs to another patient,
    so request existence is never leaked.
    """
    return PharmacyResponseService(db).get_request_responses(request_id, patient)
