from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import FileResponse, Response
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.api.http_cache import check_304_from_values, tag_response_from_values
from app.database.session import get_db
from app.models.user import User
from app.schemas.admin import (
    DashboardStats,
    DeleteImpactRead,
    MaintenanceStatusRead,
    MessageResponse,
    PendingPharmacistRead,
    UserAdminDetailRead,
    UserAdminRead,
    UserDeleteResponse,
)
from app.schemas.audit_log import AuditLogRead
from app.services.admin_service import AdminService
from app.services.audit_log_service import AuditLogService
from app.services.maintenance_service import MaintenanceService
from app.services.pharmacy_perk_service import PharmacyPerkService
from app.services.pharmacy_gps_service import PharmacyGpsService
from app.schemas.admin import (
    AdminPhotoPurgeAllResponse,
    AdminPhotoPurgeImpact,
    AdminPhotoPurgeRequest,
    AdminPhotoPurgeStaleResponse,
    AdminPhotoPreviewResponse,
    GpsLocationResponse,
    GpsLocationUpdate,
    PharmacyAdminRead,
    PharmacyPerkResponse,
)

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
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> list[PendingPharmacistRead]:
    """List pending pharmacists with their profile info, oldest first, paginated."""
    return AdminService(db).get_pending_pharmacists(limit=limit, offset=offset)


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


@router.get("/users/{user_id}/delete-impact", response_model=DeleteImpactRead)
def admin_get_delete_impact(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> DeleteImpactRead:
    """Preflight count of what a user deletion will cascade (admin only).

    Returns the live counts of medication_requests, pharmacy_responses,
    notifications, and on-disk files that will be removed by the DELETE.
    400 if the target is an admin, 404 if the user does not exist.
    """
    return AdminService(db).get_delete_impact(user_id)


@router.delete("/users/{user_id}", response_model=UserDeleteResponse)
def admin_delete_user(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> UserDeleteResponse:
    """Hard-delete a user with CASCADE (admin only).

    Cascades to medication_requests (patient), pharmacist_profiles,
    pharmacy_responses, and notifications per the FK rules. Audit rows
    where the deleted user was the actor have actor_user_id SET NULL.

    400 if the target is an admin or the actor is deleting themselves.
    404 if the user does not exist. Idempotent: a second DELETE on an
    already-deleted user returns 404.
    """
    return AdminService(db).delete_user(user_id, actor=admin)


# --- pharmacy perks (phone-disclosure + navigation) ---

@router.get("/pharmacies", response_model=list[PharmacyAdminRead])
def admin_list_pharmacies(
    perk: bool | None = Query(
        None, description="Filter by phone-perk state: true=granted, false=revoked, omitted=all"
    ),
    navigationPerk: bool | None = Query(
        None,
        alias="navigationPerk",
        description="Filter by navigation-perk state: true=granted, false=revoked, omitted=all",
    ),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> list[PharmacyAdminRead]:
    """List pharmacies with their perk state (admin only).

    Both ``perk`` and ``navigationPerk`` filters AND together when both are
    set. The admin UI uses the same list to render two side-by-side perk
    columns; the filters drive the chip-style toggles above the table.
    """
    return PharmacyPerkService(db).list_pharmacies(
        perk=perk,
        navigation_perk=navigationPerk,
        limit=limit,
        offset=offset,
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
        navigation_perk_granted=profile.navigation_perk_granted,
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
        navigation_perk_granted=profile.navigation_perk_granted,
        message=(
            "Pharmacist already did not have the phone-disclosure perk."
            if not profile.phone_perk_granted
            else "Phone-disclosure perk revoked."
        ),
    )


@router.post(
    "/pharmacies/{user_id}/navigation-perk",
    response_model=PharmacyPerkResponse,
)
def admin_grant_navigation_perk(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> PharmacyPerkResponse:
    """Grant the navigation perk to a pharmacy (admin only, idempotent).

    When granted, the patient who accepts this pharmacy's YES response gets
    a navigation icon on the response card and Google Maps directions
    auto-open on accept. Uses ``pharmacy_address`` as the destination.
    """
    user, profile = PharmacyPerkService(db).grant_navigation_perk(
        user_id, actor=admin
    )
    return PharmacyPerkResponse(
        user_id=user.id,
        phone_perk_granted=profile.phone_perk_granted,
        navigation_perk_granted=profile.navigation_perk_granted,
        message=(
            "Pharmacist already had the navigation perk."
            if profile.navigation_perk_granted
            else "Navigation perk granted."
        ),
    )


@router.delete(
    "/pharmacies/{user_id}/navigation-perk",
    response_model=PharmacyPerkResponse,
)
def admin_revoke_navigation_perk(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> PharmacyPerkResponse:
    """Revoke the navigation perk from a pharmacy (admin only, idempotent)."""
    user, profile = PharmacyPerkService(db).revoke_navigation_perk(
        user_id, actor=admin
    )
    return PharmacyPerkResponse(
        user_id=user.id,
        phone_perk_granted=profile.phone_perk_granted,
        navigation_perk_granted=profile.navigation_perk_granted,
        message=(
            "Pharmacist already did not have the navigation perk."
            if not profile.navigation_perk_granted
            else "Navigation perk revoked."
        ),
    )


# --- admin GPS location (independent from the visible address) ---


@router.put(
    "/pharmacies/{user_id}/gps-location",
    response_model=GpsLocationResponse,
)
def admin_set_gps_location(
    user_id: str,
    payload: GpsLocationUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> GpsLocationResponse:
    """Set a pharmacy's admin GPS coordinates (admin only).

    The coordinates are stored independently from the
    pharmacist-entered ``pharmacy_address``: setting them never touches
    the visible address, and NULL (never set / cleared) means "no GPS" —
    the visible address is never geocoded as a fallback.
    """
    user, profile = PharmacyGpsService(db).set_gps_location(
        user_id,
        actor=admin,
        latitude=payload.latitude,
        longitude=payload.longitude,
    )
    return GpsLocationResponse(
        user_id=user.id,
        gps_latitude=profile.gps_latitude,
        gps_longitude=profile.gps_longitude,
        message="GPS location set.",
    )


@router.delete(
    "/pharmacies/{user_id}/gps-location",
    response_model=GpsLocationResponse,
)
def admin_clear_gps_location(
    user_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> GpsLocationResponse:
    """Clear a pharmacy's admin GPS coordinates back to NULL (admin only)."""
    user, profile = PharmacyGpsService(db).clear_gps_location(
        user_id, actor=admin
    )
    return GpsLocationResponse(
        user_id=user.id,
        gps_latitude=profile.gps_latitude,
        gps_longitude=profile.gps_longitude,
        message="GPS location cleared.",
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


# --- photo purge (F11) ---


@router.get("/photos/purge-impact", response_model=AdminPhotoPurgeImpact)
def admin_photo_purge_impact(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminPhotoPurgeImpact:
    """Preflight counts for photo-purge operations (admin only).

    Returns live counts of ``image_path`` rows on ``medication_requests``
    (total and stale-past-retention). Used by the confirmation dialog UI.
    """
    impact = AdminService(db).get_photo_purge_impact()
    return AdminPhotoPurgeImpact(**impact)


@router.post("/photos/purge-stale", response_model=AdminPhotoPurgeStaleResponse)
def admin_photo_purge_stale(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminPhotoPurgeStaleResponse:
    """Force the retention sweep now (admin only).

    Deletes on-disk prescription-image files older than the retention window.
    The DB rows are NEVER touched. Returns a summary of the sweep.
    """
    result = AdminService(db).bulk_purge_stale(admin)
    return AdminPhotoPurgeStaleResponse(
        message=f"Retention sweep complete. {result['deleted']} files removed.",
        deleted_prescription_images=result["deleted"],
        duration_seconds=result["duration_seconds"],
    )


@router.post("/photos/purge-all", response_model=AdminPhotoPurgeAllResponse)
def admin_photo_purge_all(
    body: AdminPhotoPurgeRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminPhotoPurgeAllResponse:
    """Delete EVERY prescription-image file regardless of age (admin only).

    The typed-string gate (body.confirm == "PURGE ALL") rejects accidental
    blank POSTs with 422 before the handler runs. DB rows are NEVER touched.
    Returns a summary of the purge.
    """
    result = AdminService(db).bulk_purge_all(admin, confirm=body.confirm)
    return AdminPhotoPurgeAllResponse(
        message=f"All prescription images purged. {result['deleted']} files removed.",
        deleted_prescription_images=result["deleted"],
        duration_seconds=result["duration_seconds"],
    )


@router.get("/photos/preview", response_model=AdminPhotoPreviewResponse)
def admin_photo_preview(
    scope: str = Query("stale", pattern="^(stale|all)$"),
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminPhotoPreviewResponse:
    """Paginated preview of prescription-image rows (admin only).

    ``scope=stale`` (default) returns only rows older than the retention
    window. ``scope=all`` returns every non-empty image_path. Ordered
    ``created_at ASC`` so the list matches the sweep order.
    """
    result = AdminService(db).preview_photos(scope=scope, offset=offset, limit=limit)
    return AdminPhotoPreviewResponse(**result)
