from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.api.http_cache import check_304_from_values, tag_response_from_values
from app.database.session import get_db
from app.models.user import User
from app.schemas.admin import (
    DashboardStats,
    MaintenanceStatusRead,
    MessageResponse,
    PendingPharmacistRead,
    UserAdminDetailRead,
    UserAdminRead,
)
from app.schemas.audit_log import AuditLogRead
from app.services.admin_service import AdminService
from app.services.audit_log_service import AuditLogService
from app.services.maintenance_service import MaintenanceService
from app.services.pharmacy_perk_service import PharmacyPerkService
from app.schemas.admin import PharmacyAdminRead, PharmacyPerkResponse

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/dashboard", response_model=DashboardStats)
def admin_dashboard(
    request: Request,
    response: Response,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> DashboardStats:
    """Platform statistics (admin only)."""
    stats = AdminService(db).get_dashboard_stats()
    values = stats.model_dump()
    if cached := check_304_from_values(request, values):
        return cached
    tag_response_from_values(response, values)
    return stats


@router.get(
    "/pharmacists/pending",
    response_model=list[PendingPharmacistRead],
)
def list_pending_pharmacists(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> list[PendingPharmacistRead]:
    """List pending pharmacists with their profile info, oldest first."""
    return AdminService(db).get_pending_pharmacists()


@router.post(
    "/pharmacists/{user_id}/approve",
    response_model=MessageResponse,
)
def approve_pharmacist(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Approve a pending pharmacist (admin only)."""
    AdminService(db).approve_pharmacist(user_id, actor=admin)
    return MessageResponse(message="Pharmacist approved")


@router.post(
    "/pharmacists/{user_id}/reject",
    response_model=MessageResponse,
)
def reject_pharmacist(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Reject a pending pharmacist (admin only)."""
    AdminService(db).reject_pharmacist(user_id, actor=admin)
    return MessageResponse(message="Pharmacist rejected")


@router.get("/pharmacists/{user_id}/document")
def view_pharmacist_document(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> FileResponse:
    """Serve a pharmacist's verification document (admin only)."""
    from app.core.storage import get_storage

    key = AdminService(db).get_pharmacist_document_key(user_id)
    storage = get_storage()
    abs_path = storage.absolute_path(key)
    if abs_path is not None:
        return FileResponse(abs_path)
    from app.core.storage import open_to_tempfile

    tmp_path, cleanup = open_to_tempfile(key)
    return FileResponse(tmp_path, background=cleanup)


@router.get("/audit-logs", response_model=list[AuditLogRead])
def list_audit_logs(
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> list[AuditLogRead]:
    """List audit logs, newest first, paginated (admin only)."""
    return AuditLogService(db).get_logs(limit=limit, offset=offset)


@router.get("/users", response_model=list[UserAdminRead])
def admin_list_users(
    role: str | None = Query(None, description="Filter by role: patient, pharmacist, admin"),
    status: str | None = Query(None, description="Filter by status: active, pending, approved, rejected, suspended"),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> list[UserAdminRead]:
    """List all users with optional filters (admin only)."""
    # Reject unknown enum values explicitly so a typo in the admin UI's filter
    # surfaces as a clear 400 instead of silently returning an empty list
    # (which masks the misbehaving filter).
    _VALID_ROLES = {"patient", "pharmacist", "admin"}
    _VALID_STATUSES = {"active", "pending", "approved", "rejected", "suspended"}
    if role is not None and role not in _VALID_ROLES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid role '{role}'. Valid: {sorted(_VALID_ROLES)}.",
        )
    if status is not None and status not in _VALID_STATUSES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid status '{status}'. Valid: {sorted(_VALID_STATUSES)}.",
        )
    users = AdminService(db).list_users(
        role=role,
        status=status,
        limit=limit,
        offset=offset,
    )
    return [UserAdminRead.model_validate(u) for u in users]


@router.get("/users/{user_id}", response_model=UserAdminDetailRead)
def admin_get_user(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> UserAdminDetailRead:
    """Get user details by ID (admin only)."""
    svc = AdminService(db)
    user = svc.get_user(user_id)
    return UserAdminDetailRead(
        id=user.id,
        name=user.name,
        phone=user.phone,
        role=user.role,
        status=user.status,
        created_at=user.created_at,
    )


@router.post("/users/{user_id}/suspend", response_model=MessageResponse)
def admin_suspend_user(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Suspend a user account (admin only). Cannot suspend own account."""
    AdminService(db).suspend_user(user_id, actor=admin)
    return MessageResponse(message="User suspended")


@router.post("/users/{user_id}/reactivate", response_model=MessageResponse)
def admin_reactivate_user(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Reactivate a suspended user account (admin only)."""
    AdminService(db).reactivate_user(user_id, actor=admin)
    return MessageResponse(message="User reactivated")


# --- phone-disclosure perk (pharmacy) ---

@router.get("/pharmacies", response_model=list[PharmacyAdminRead])
def admin_list_pharmacies(
    perk: bool | None = Query(
        None, description="Filter by phone-perk state: true=granted, false=revoked, omitted=all"
    ),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> list[PharmacyAdminRead]:
    """List pharmacies with their perk state (admin only)."""
    return PharmacyPerkService(db).list_pharmacies(
        perk=perk, limit=limit, offset=offset
    )


@router.post(
    "/pharmacies/{user_id}/phone-perk",
    response_model=PharmacyPerkResponse,
)
def admin_grant_phone_perk(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> PharmacyPerkResponse:
    """Grant the phone-disclosure perk to a pharmacy (admin only, idempotent)."""
    user, profile = PharmacyPerkService(db).grant_perk(user_id, actor=admin)
    return PharmacyPerkResponse(
        user_id=user.id,
        phone_perk_granted=profile.phone_perk_granted,
        message=(
            "Pharmacist already had the phone-disclosure perk."
            if profile.phone_perk_granted
            else "Phone-disclosure perk granted."
        ),
    )


@router.delete(
    "/pharmacies/{user_id}/phone-perk",
    response_model=PharmacyPerkResponse,
)
def admin_revoke_phone_perk(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> PharmacyPerkResponse:
    """Revoke the phone-disclosure perk from a pharmacy (admin only, idempotent)."""
    user, profile = PharmacyPerkService(db).revoke_perk(user_id, actor=admin)
    return PharmacyPerkResponse(
        user_id=user.id,
        phone_perk_granted=profile.phone_perk_granted,
        message=(
            "Pharmacist already did not have the phone-disclosure perk."
            if not profile.phone_perk_granted
            else "Phone-disclosure perk revoked."
        ),
    )


@router.get("/maintenance/status", response_model=MaintenanceStatusRead)
def admin_maintenance_status(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MaintenanceStatusRead:
    """Get current maintenance mode status (admin only)."""
    return MaintenanceStatusRead(enabled=MaintenanceService(db).is_enabled())


@router.post("/maintenance/enable", response_model=MessageResponse)
def admin_enable_maintenance(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Enable platform maintenance mode (admin only)."""
    MaintenanceService(db).enable_maintenance(actor_id=admin.id)
    return MessageResponse(message="Maintenance mode enabled")


@router.post("/maintenance/disable", response_model=MessageResponse)
def admin_disable_maintenance(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Disable platform maintenance mode (admin only)."""
    MaintenanceService(db).disable_maintenance(actor_id=admin.id)
    return MessageResponse(message="Maintenance mode disabled")
