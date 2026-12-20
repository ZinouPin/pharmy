from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_approved_pharmacist, get_current_patient
from app.database.session import get_db
from app.models.user import User
from app.schemas.analytics import PatientAnalytics, PharmacistAnalytics
from app.services.analytics_service import AnalyticsService

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/patient", response_model=PatientAnalytics)
def patient_analytics(
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> PatientAnalytics:
    """Aggregate statistics for the authenticated patient."""
    return AnalyticsService(db).get_patient_analytics(patient)


@router.get("/pharmacist", response_model=PharmacistAnalytics)
def pharmacist_analytics(
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> PharmacistAnalytics:
    """Aggregate statistics for the authenticated (approved) pharmacist."""
    return AnalyticsService(db).get_pharmacist_analytics(pharmacist)
