"""Background job: expire medication requests whose time is up.

Pure background task. No FastAPI / router imports — only the SQLAlchemy
SessionLocal and MedicationRequestService. Designed to be invoked by the CLI
runner (scripts/run_expiration_job.py) or any external scheduler (cron, etc.).
"""

from app.database.session import SessionLocal
from app.services.medication_request_service import MedicationRequestService


def run_expiration_job() -> int:
    """Run one expiration pass.

    Opens its own DB session, expires all currently-due active requests in a
    single UPDATE (via MedicationRequestService -> repository), then closes the
    session. Returns the number of requests expired in this run.
    """
    db = SessionLocal()
    try:
        count = MedicationRequestService(db).expire_requests()
        return count
    finally:
        db.close()
