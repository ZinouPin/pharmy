"""Patient-facing Open Services directory (read-only).

``GET /open-services/pharmacies`` — effectively-open pharmacies in ONE
strictly-scoped wilaya, nearest-first when the patient shares
coordinates. ``GET /open-services/entries`` — open admin-curated
entries (dentist/doctor/clinic) with the same sorting contract.

Both return 200 with fresh arrays on every call (no ETag/304 — the
payload varies per patient location and live presence state, same
rationale as ``/notifications``). No coordinates or internal IDs on
the wire. Schedule state travels as Algiers wall-clock ``HH:MM``
strings evaluated server-side per request.
"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_patient
from app.database.session import get_db
from app.models.user import User
from app.schemas.open_services import (
    OpenEntryPatientRead,
    OpenPharmacyRead,
    PatientScheduleRead,
)
from app.services.open_services_service import OpenServicesService

router = APIRouter(prefix="/open-services", tags=["open-services"])


@router.get("/pharmacies", response_model=list[OpenPharmacyRead])
def list_open_pharmacies(
    wilaya: str = Query(..., min_length=2, max_length=2),
    patient_latitude: float | None = Query(default=None, ge=-90, le=90),
    patient_longitude: float | None = Query(default=None, ge=-180, le=180),
    search: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=100, ge=1, le=200),
    db: Session = Depends(get_db),
    _patient: User = Depends(get_current_patient),
) -> list[OpenPharmacyRead]:
    """Open pharmacies in the selected wilaya (strict scope)."""
    return OpenServicesService(db).list_open_pharmacies(
        wilaya_code=wilaya,
        patient_latitude=patient_latitude,
        patient_longitude=patient_longitude,
        search=search,
        limit=limit,
    )


@router.get("/entries", response_model=list[OpenEntryPatientRead])
def list_open_entries(
    kind: str | None = Query(default=None, max_length=16),
    wilaya: str | None = Query(default=None, min_length=2, max_length=2),
    search: str | None = Query(default=None, max_length=200),
    patient_latitude: float | None = Query(default=None, ge=-90, le=90),
    patient_longitude: float | None = Query(default=None, ge=-180, le=180),
    limit: int = Query(default=100, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _patient: User = Depends(get_current_patient),
) -> list[OpenEntryPatientRead]:
    """Open directory entries (dentist/doctor/clinic), nearest-first."""
    return OpenServicesService(db).list_entries_patient(
        kind=kind,
        wilaya_code=wilaya,
        search=search,
        patient_latitude=patient_latitude,
        patient_longitude=patient_longitude,
        limit=limit,
        offset=offset,
    )


@router.get("/entries/{entry_id}/schedule", response_model=PatientScheduleRead)
def get_entry_schedule(
    entry_id: str,
    db: Session = Depends(get_db),
    _patient: User = Depends(get_current_patient),
) -> PatientScheduleRead:
    """Public weekly hours for one entry (the "View hours" expander).
    Deactivated rows 404 — the patient list never links them here."""
    return OpenServicesService(db).get_entry_schedule_patient(entry_id)
