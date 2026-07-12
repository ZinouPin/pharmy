from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.api.deps import get_current_approved_pharmacist, get_current_patient
from app.database.session import get_db
from app.models.user import User
from app.schemas.dashboard import PatientDashboardRead, PharmacistDashboardRead
from app.services.dashboard_service import DashboardService

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


@router.get("/patient", response_model=PatientDashboardRead)
def patient_dashboard(
    db: Session = Depends(get_db),
    patient: User = Depends(get_current_patient),
) -> PatientDashboardRead:
    """Patient dashboard summary counts."""
    return DashboardService(db).get_patient_dashboard(patient)


@router.get("/pharmacist", response_model=PharmacistDashboardRead)
def pharmacist_dashboard(
    db: Session = Depends(get_db),
    pharmacist: User = Depends(get_current_approved_pharmacist),
) -> PharmacistDashboardRead:
    """Approved pharmacist dashboard summary counts."""
    return DashboardService(db).get_pharmacist_dashboard(pharmacist)
