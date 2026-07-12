from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacy_response_repository import PharmacyResponseRepository
from app.schemas.analytics import PatientAnalytics, PharmacistAnalytics


class AnalyticsService:
    """Computes aggregate statistics from existing records (COUNT queries only)."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.request_repo = MedicationRequestRepository(db)
        self.response_repo = PharmacyResponseRepository(db)

    def get_patient_analytics(self, patient: User) -> PatientAnalytics:
        pid = str(patient.id)
        now = datetime.now(timezone.utc)

        return PatientAnalytics(
            total_requests=self.request_repo.count_total(pid),
            active_requests=self.request_repo.count_active_unexpired(pid, now),
            fulfilled_requests=self.request_repo.count_by_status(pid, "fulfilled"),
            expired_requests=self.request_repo.count_expired(pid, now),
            cancelled_requests=self.request_repo.count_by_status(pid, "cancelled"),
        )

    def get_pharmacist_analytics(self, pharmacist: User) -> PharmacistAnalytics:
        phid = str(pharmacist.id)

        return PharmacistAnalytics(
            total_responses=self.response_repo.count_by_pharmacist(phid),
            yes_responses=self.response_repo.count_by_pharmacist_and_status(phid, "YES"),
            no_responses=self.response_repo.count_by_pharmacist_and_status(phid, "NO"),
            fulfilled_requests=self.request_repo.count_fulfilled_for_pharmacist(phid),
        )
