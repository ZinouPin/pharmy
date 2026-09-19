"""Admin Open Services console (entry CRUD + availability + schedules).

Full management for dentists/doctors/clinics: create, edit (address
and GPS independently — sending one never touches the other), open
toggle, soft-disable, weekly operating schedules, and date exceptions
(holidays / temporary closures). Pharmacy GPS stays on the existing
``/admin/pharmacies/{user_id}/gps-location`` endpoints — this router
does not duplicate pharmacy administration, and pharmacies NEVER get
schedules (presence + manual flag only).
"""
from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.database.session import get_db
from app.models.user import User
from app.schemas.open_services import (
    OpenEntryAdminRead,
    OpenEntryCreate,
    OpenEntryUpdate,
    ScheduleExceptionCreate,
    ScheduleExceptionRead,
    WeeklyScheduleRead,
    WeeklyScheduleUpdate,
)
from app.services.open_services_service import OpenServicesService

router = APIRouter(prefix="/admin/open-services", tags=["admin-open-services"])


@router.get("/entries", response_model=list[OpenEntryAdminRead])
def admin_list_entries(
    kind: str | None = Query(default=None, max_length=16),
    wilaya: str | None = Query(default=None, min_length=2, max_length=2),
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin),
) -> list[OpenEntryAdminRead]:
    """All entries, any flag state (admin only)."""
    return OpenServicesService(db).list_entries_admin(
        kind=kind, wilaya_code=wilaya, limit=limit, offset=offset
    )


@router.post("/entries", response_model=OpenEntryAdminRead, status_code=201)
def admin_create_entry(
    payload: OpenEntryCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> OpenEntryAdminRead:
    """Create a directory entry (admin only)."""
    return OpenServicesService(db).create_entry(payload, actor=admin)


@router.patch("/entries/{entry_id}", response_model=OpenEntryAdminRead)
def admin_update_entry(
    entry_id: str,
    payload: OpenEntryUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> OpenEntryAdminRead:
    """Partial entry update (admin only)."""
    return OpenServicesService(db).update_entry(entry_id, payload, actor=admin)


@router.delete("/entries/{entry_id}", response_model=OpenEntryAdminRead)
def admin_disable_entry(
    entry_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> OpenEntryAdminRead:
    """Soft-delete an entry: inactive + closed (admin only)."""
    return OpenServicesService(db).disable_entry(entry_id, actor=admin)


@router.get("/entries/{entry_id}/schedule", response_model=WeeklyScheduleRead)
def admin_get_schedule(
    entry_id: str,
    db: Session = Depends(get_db),
    _admin: User = Depends(get_current_admin),
) -> WeeklyScheduleRead:
    """Full weekly schedule + exception rows for the editor (admin only)."""
    return OpenServicesService(db).get_schedule_admin(entry_id)


@router.put("/entries/{entry_id}/schedule", response_model=WeeklyScheduleRead)
def admin_replace_schedule(
    entry_id: str,
    payload: WeeklyScheduleUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> WeeklyScheduleRead:
    """Replace the whole week (admin only). Validated all-or-nothing;
    the activation flag is never touched by schedule saves."""
    return OpenServicesService(db).replace_schedule(
        entry_id, payload, actor=admin
    )


@router.post(
    "/entries/{entry_id}/exceptions",
    response_model=ScheduleExceptionRead,
    status_code=201,
)
def admin_add_exception(
    entry_id: str,
    payload: ScheduleExceptionCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ScheduleExceptionRead:
    """Close one date — holiday or temporary closure (admin only).
    Weekly rows are untouched; the closure expires by date on its own."""
    return OpenServicesService(db).add_exception(
        entry_id, payload, actor=admin
    )


@router.delete(
    "/entries/{entry_id}/exceptions/{exception_id}",
    response_model=ScheduleExceptionRead,
)
def admin_delete_exception(
    entry_id: str,
    exception_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ScheduleExceptionRead:
    """Remove a closed-date override so the schedule resumes (admin only)."""
    return OpenServicesService(db).delete_exception(
        entry_id, exception_id, actor=admin
    )
