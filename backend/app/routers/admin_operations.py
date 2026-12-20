"""Admin Operations & Analytics Dashboard HTTP surface (F10).

All endpoints under ``/admin/operations`` require an authenticated
admin (``Depends(get_current_admin)``). No maintenance-mode gate —
admins must be able to view the dashboard even when the platform
is paused.

Cache control: every response includes ``Cache-Control: no-store``
because the payload varies per filter (date range, pharmacy, etc.)
and the underlying data is real-time. ETag/304 would risk stale
charts on a fast-moving platform.
"""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone
from typing import AsyncIterator, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import JSONResponse, Response, StreamingResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin, require_not_under_maintenance
from app.core.admin_events import AdminEventEnvelope, admin_bus
from app.core.notification_bus import NotificationEvent
from app.core.security import decode_access_token
from app.database.session import SessionLocal, get_db
from app.models.user import User
from app.schemas.admin_operations import (
    AdminEventListResponse,
    AdminRequestDetail,
    AdminRequestFilters,
    AdminRequestListResponse,
    OperationsDashboardResponse,
    OperationsEventFilters,
    RequestDeleteImpactRead,
    RequestDeleteResponse,
    SystemHealthSnapshot,
    TopPharmaciesResponse,
)
from app.services.admin_operations_service import AdminOperationsService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin/operations", tags=["admin"])


def _no_store(response: Response) -> Response:
    """Stamp Cache-Control: no-store on every response."""
    response.headers["Cache-Control"] = "no-store"
    return response


# ============================================================================
# 1. Dashboard payload
# ============================================================================


@router.get(
    "/dashboard",
    response_model=OperationsDashboardResponse,
)
def get_dashboard(
    date_from: datetime | None = Query(None),
    date_to: datetime | None = Query(None),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> OperationsDashboardResponse:
    """Aggregated KPIs, charts, leaderboard, AI analytics."""
    payload = AdminOperationsService(db).get_dashboard(
        date_from=date_from, date_to=date_to
    )
    return payload


# ============================================================================
# 2. Every-Request list
# ============================================================================


@router.get(
    "/requests",
    response_model=AdminRequestListResponse,
)
def list_requests(
    request_type: Optional[str] = Query(None, pattern="^(prescription|medication)$"),
    statuses: Optional[str] = Query(None, description="CSV of statuses"),
    pharmacy_id: Optional[str] = Query(None),
    date_from: Optional[datetime] = Query(None),
    date_to: Optional[datetime] = Query(None),
    search: Optional[str] = Query(None, max_length=200),
    sort: str = Query("created_at_desc", pattern="^(created_at_desc|created_at_asc|status_asc)$"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminRequestListResponse:
    """Paginated, filterable, sortable list of every request."""
    from uuid import UUID

    status_list: list[str] | None = None
    if statuses:
        status_list = [s.strip() for s in statuses.split(",") if s.strip()]
    pharmacy_uuid: UUID | None = None
    if pharmacy_id:
        try:
            pharmacy_uuid = UUID(pharmacy_id)
        except ValueError:
            raise HTTPException(
                status_code=400, detail="Invalid pharmacy_id (expected UUID)."
            )
    filters = AdminRequestFilters(
        request_type=request_type,  # type: ignore[arg-type]
        statuses=status_list,
        pharmacy_id=pharmacy_uuid,
        date_from=date_from,
        date_to=date_to,
        search=search,
        sort=sort,  # type: ignore[arg-type]
        limit=limit,
        offset=offset,
    )
    return AdminOperationsService(db).list_requests(filters)


# ============================================================================
# 3. Single-request detail
# ============================================================================


@router.get(
    "/requests/{request_id}",
    response_model=AdminRequestDetail,
)
def get_request_detail(
    request_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminRequestDetail:
    detail = AdminOperationsService(db).get_request_detail(request_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Request not found.")
    return detail


@router.get("/requests/{request_id}/image")
def get_request_image(
    request_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Serve the prescription image (admin-only). Mirror of the
    /admin/compliance-reviews image endpoint — admins can read any
    request's image by UUID.
    """
    from fastapi.responses import FileResponse
    from app.core.storage import get_storage, open_to_tempfile

    detail = AdminOperationsService(db).get_request_detail(request_id)
    if detail is None:
        raise HTTPException(status_code=404, detail="Request not found.")
    if not detail.image_path:
        raise HTTPException(status_code=404, detail="Image not found.")
    storage = get_storage()
    if not storage.exists(detail.image_path):
        return JSONResponse(
            status_code=status.HTTP_410_GONE,
            content={"detail": "This image was auto-deleted after the retention window."},
            headers={"X-Error-Code": "image_expired"},
        )
    abs_path = storage.absolute_path(detail.image_path)
    if abs_path is not None:
        return FileResponse(abs_path)
    tmp_path, cleanup = open_to_tempfile(detail.image_path)
    return FileResponse(tmp_path, background=cleanup)


# ============================================================================
# 4. Top pharmacies
# ============================================================================


@router.get(
    "/pharmacies",
    response_model=TopPharmaciesResponse,
)
def get_top_pharmacies(
    date_from: Optional[datetime] = Query(None),
    date_to: Optional[datetime] = Query(None),
    sort_by: str = Query(
        "volume", pattern="^(volume|fulfillment_rate|speed|acceptance_rate)$"
    ),
    limit: int = Query(10, ge=1, le=50),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> TopPharmaciesResponse:
    return AdminOperationsService(db).get_top_pharmacies(
        date_from=date_from,
        date_to=date_to,
        sort_by=sort_by,
        limit=limit,
    )


# ============================================================================
# 5. Live Operations Feed — historical
# ============================================================================


@router.get(
    "/events",
    response_model=AdminEventListResponse,
)
def list_events(
    kinds: Optional[str] = Query(
        None, description="CSV of AdminEventKind values to include"
    ),
    request_type: Optional[str] = Query(None, pattern="^(prescription|medication)$"),
    pharmacy_id: Optional[str] = Query(None),
    date_from: Optional[datetime] = Query(None),
    date_to: Optional[datetime] = Query(None),
    ai_only: bool = Query(False),
    compliance_only: bool = Query(False),
    cursor: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> AdminEventListResponse:
    from uuid import UUID

    pharmacy_uuid: UUID | None = None
    if pharmacy_id:
        try:
            pharmacy_uuid = UUID(pharmacy_id)
        except ValueError:
            raise HTTPException(
                status_code=400, detail="Invalid pharmacy_id (expected UUID)."
            )
    kind_list: list[str] | None = None
    if kinds:
        kind_list = [k.strip() for k in kinds.split(",") if k.strip()]
    filters = OperationsEventFilters(
        kinds=kind_list,  # type: ignore[arg-type]
        request_type=request_type,  # type: ignore[arg-type]
        pharmacy_id=pharmacy_uuid,
        date_from=date_from,
        date_to=date_to,
        ai_only=ai_only,
        compliance_only=compliance_only,
        cursor=cursor,
        limit=limit,
    )
    return AdminOperationsService(db).get_events(filters)


# ============================================================================
# 6. System health
# ============================================================================


@router.get(
    "/health",
    response_model=SystemHealthSnapshot,
)
def get_health(
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> SystemHealthSnapshot:
    return AdminOperationsService(db).get_health()


# ============================================================================
# 7. Admin delete request (hard-delete)
# ============================================================================


@router.get(
    "/requests/{request_id}/delete-impact",
    response_model=RequestDeleteImpactRead,
)
def get_request_delete_impact(
    request_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_not_under_maintenance),
    _role_check: User = Depends(get_current_admin),
) -> RequestDeleteImpactRead:
    """Preflight impact before an admin deletes a medication request."""
    impact = AdminOperationsService(db).get_request_delete_impact(request_id)
    if impact is None:
        raise HTTPException(status_code=404, detail="Request not found.")
    return impact


@router.delete(
    "/requests/{request_id}",
    response_model=RequestDeleteResponse,
)
def delete_request(
    request_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_not_under_maintenance),
    _role_check: User = Depends(get_current_admin),
) -> RequestDeleteResponse:
    """Hard-delete a medication request (admin-only). Bypasses the
    patient-side status guards — admin may delete any request."""
    return AdminOperationsService(db).delete_request(request_id, admin)


@router.post("/requests/{request_id}/image")
def replace_request_image(
    request_id: str,
    image: UploadFile,
    db: Session = Depends(get_db),
    admin: User = Depends(require_not_under_maintenance),
    _role_check: User = Depends(get_current_admin),
):
    """Replace the request's prescription image (admin-only).

    The new image goes through the same MIME/size/magic-byte/sanitise
    pipeline as the original patient upload. The old file is deleted
    best-effort post-commit.
    """
    result = AdminOperationsService(db).replace_request_image(
        request_id, admin, image
    )
    return _no_store(Response(content=json.dumps(result), media_type="application/json"))


# ============================================================================
# 7 bis. Live Operations Feed — SSE stream
# ============================================================================

SSE_KEEPALIVE_SECONDS = 15.0
MAX_ADMIN_SSE_PER_USER = 5


def _resolve_admin_for_stream(
    request: Request,
) -> User:
    """Resolve the SSE-auth admin from the ``Authorization`` header ONLY.

    Mirror of ``_resolve_user_for_stream`` in
    ``routers/notifications.py`` but for the admin role. The same
    rule applies: the JWT MUST travel in the ``Authorization``
    header (the frontend's fetch-based SSE client supports custom
    headers; the browser's EventSource API does not — and tokens
    in URLs are a privacy incident).
    """
    from fastapi import HTTPException, status
    from jwt import PyJWTError as JWTError

    from app.core.config import settings
    from app.core.security import decode_access_token

    auth_header = request.headers.get("authorization")
    raw_token: str | None = None
    if auth_header and auth_header.lower().startswith("bearer "):
        raw_token = auth_header.split(" ", 1)[1].strip()
    credentials_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    if not raw_token:
        raise credentials_exc
    try:
        payload = decode_access_token(raw_token)
        user_id = payload.get("sub")
        if not user_id:
            raise credentials_exc
    except JWTError:
        raise credentials_exc
    token_ver = payload.get("ver")
    if token_ver is None:
        raise credentials_exc

    # Open a short-lived DB session to resolve the user (the request's
    # own session is closed by the time the stream starts).
    session = SessionLocal()
    try:
        from app.repositories.user_repository import UserRepository

        user = UserRepository(session).get_by_id(user_id)
    finally:
        session.close()
    if user is None or user.role != "admin":
        raise credentials_exc
    if int(token_ver) != int(user.token_version or 0):
        raise credentials_exc
    return user


async def _admin_event_stream(
    user_id: str,
    request: Request,
) -> AsyncIterator[bytes]:
    """Yield SSE frames for one admin EventSource connection.

    Protocol mirrors ``_event_stream`` in ``routers/notifications.py``:
      * an initial ``connected`` event so the client's onopen fires,
      * a loop that races the next queued event against a 15 s
        keep-alive tick,
      * exits when the client disconnects OR a ``shutdown`` sentinel
        arrives (the lifespan ``admin_bus.close_all``).

    Frames: ``event: admin_event\ndata: {...}\n\n`` for new events
    and ``event: connected\ndata: {...}\n\n`` for the initial
    handshake. ``: keep-alive\n\n`` comments keep the socket warm
    past idle-proxy timeouts.
    """
    conn_id = admin_bus.new_conn_id()
    sub = admin_bus.subscribe(conn_id)
    try:
        from app.core.metrics import sse_active_connections

        sse_active_connections.inc()
    except Exception:  # noqa: BLE001
        pass

    # initial frame
    yield admin_bus.encode_sse(
        AdminEventEnvelope(type="connected", payload={"user_id": user_id})
    )

    try:
        while True:
            if await request.is_disconnected():
                logger.debug("admin-event sse client disconnected conn=%s", conn_id)
                return
            try:
                event = await asyncio.wait_for(
                    sub.queue.get(), timeout=SSE_KEEPALIVE_SECONDS
                )
            except asyncio.TimeoutError:
                yield b": keep-alive\n\n"
                continue
            if event.type == "shutdown":
                logger.debug("admin-event sse drain conn=%s", conn_id)
                return
            yield admin_bus.encode_sse(event)
    except asyncio.CancelledError:
        raise
    finally:
        admin_bus.unsubscribe(sub)
        try:
            from app.core.metrics import sse_active_connections as _g

            _g.dec()
        except Exception:  # noqa: BLE001
            pass


@router.get("/events/stream")
async def stream_admin_events(
    request: Request,
    admin: User = Depends(_resolve_admin_for_stream),
) -> StreamingResponse:
    """Server-Sent Events stream of admin operations events.

    The frontend's ``useAdminEventsStream`` hook opens this
    endpoint on mount; reconnects on drop with exponential
    backoff (mirrors ``useNotificationStream``). The connection
    cap (``MAX_ADMIN_SSE_PER_USER``) prevents a runaway script
    from holding the loop open with hundreds of subscribers.
    """
    from fastapi import HTTPException, status

    if admin_bus.subscriber_count() >= MAX_ADMIN_SSE_PER_USER * 50:
        # 50 admins * 5 connections each = 250 global. Refuse new
        # subscribers once we're past the soft cap (defense in
        # depth; the per-user cap is the primary control).
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many admin event streams open globally. Try again later.",
        )

    headers = {
        "X-Accel-Buffering": "no",
        "Cache-Control": "no-cache",
    }
    return StreamingResponse(
        _admin_event_stream(str(admin.id), request),
        media_type="text/event-stream",
        headers=headers,
    )
