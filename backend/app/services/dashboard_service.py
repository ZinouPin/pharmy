from datetime import datetime, timezone

from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacy_response_repository import PharmacyResponseRepository
from app.schemas.dashboard import PatientDashboardRead, PharmacistDashboardRead


class DashboardService:
    """Assembles dashboard summary counts for patients and pharmacists."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.request_repo = MedicationRequestRepository(db)
        self.response_repo = PharmacyResponseRepository(db)

    def get_patient_dashboard(self, patient: User) -> PatientDashboardRead:
        pid = str(patient.id)
        now = datetime.now(timezone.utc)

        active = self.request_repo.count_active_unexpired(pid, now)
        fulfilled = self.request_repo.count_by_status(pid, "fulfilled")
        expired = self.request_repo.count_expired(pid, now)
        cancelled = self.request_repo.count_by_status(pid, "cancelled")
        total = self.request_repo.count_total(pid)

        return PatientDashboardRead(
            active_requests=active,
            fulfilled_requests=fulfilled,
            expired_requests=expired,
            cancelled_requests=cancelled,
            total_requests=total,
        )

    def get_pharmacist_dashboard(self, pharmacist: User) -> PharmacistDashboardRead:
        phid = str(pharmacist.id)
        now = datetime.now(timezone.utc)

        total = self.response_repo.count_by_pharmacist(phid)
        yes = self.response_repo.count_by_pharmacist_and_status(phid, "YES")
        no = self.response_repo.count_by_pharmacist_and_status(phid, "NO")
        active_available = self.request_repo.count_active_available(now)

        return PharmacistDashboardRead(
            responses_sent=total,
            yes_responses=yes,
            no_responses=no,
            active_requests_available=active_available,
        )
