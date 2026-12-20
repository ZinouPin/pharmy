import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.upload_validation import check_upload_size
from app.database.session import get_db
from app.models.user import User
from app.schemas.manual_review import (
    ManualReviewApprovedResponse,
    ManualReviewDetail,
    ManualReviewListResponse,
    ManualReviewListItem,
    ManualReviewRedactResponse,
    RejectRequest,
)
from app.schemas.admin import MessageResponse
from app.services.manual_review_service import ManualReviewService

router = APIRouter(prefix="/admin/manual-reviews", tags=["admin"])


@router.get("", response_model=ManualReviewListResponse)
def list_manual_reviews(
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ManualReviewListResponse:
    """List pending manual reviews, oldest first."""
    svc = ManualReviewService(db)
    items, total = svc.list_pending(skip=offset, limit=limit)
    return ManualReviewListResponse(
        items=[ManualReviewListItem(**i) for i in items],
        total=total,
    )


@router.get("/{review_id}", response_model=ManualReviewDetail)
def get_manual_review_detail(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ManualReviewDetail:
    """Get manual review detail (acquires the review lock).

    Returns 423 Locked if another admin holds a non-expired lock.
    """
    svc = ManualReviewService(db)
    detail = svc.get_detail(review_id, admin)
    db.commit()
    return ManualReviewDetail(**detail)


@router.get("/{review_id}/image")
def get_manual_review_image(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Serve the manual crop image for the review (admin only)."""
    from app.core.storage import get_storage, open_to_tempfile

    svc = ManualReviewService(db)
    detail = svc.get_detail(review_id, admin)
    storage = get_storage()
    if not storage.exists(detail["image_path"]):
        return JSONResponse(
            status_code=status.HTTP_410_GONE,
            content={"detail": "This image was auto-deleted after the retention window."},
            headers={"X-Error-Code": "image_expired"},
        )
    abs_path = storage.absolute_path(detail["image_path"])
    if abs_path is not None:
        return FileResponse(abs_path)
    tmp_path, cleanup = open_to_tempfile(detail["image_path"])
    return FileResponse(tmp_path, background=cleanup)


@router.post("/{review_id}/heartbeat", response_model=dict)
def manual_review_heartbeat(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> dict:
    """Renew the review lock for the current admin."""
    svc = ManualReviewService(db)
    result = svc.heartbeat(review_id, admin)
    db.commit()
    return result


@router.post("/{review_id}/cancel-review", response_model=MessageResponse)
def manual_review_cancel(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Release the review lock.

    P1-1 fix: explicit `db.commit()` after the service call. The service
    uses `flush()` only, mirroring `get_detail` (line 53) and `heartbeat`
    (line 85) which both commit. Without the commit, `get_db()` rolls
    back the flush on session close — the admin sees success but the
    lock is still held for 15 minutes. They cannot approve/reject and
    no other admin can take over.
    """
    ManualReviewService(db).cancel_review(review_id, admin)
    db.commit()
    return MessageResponse(message="Review cancelled.")


@router.post("/{review_id}/approve", response_model=ManualReviewApprovedResponse)
def manual_review_approve(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ManualReviewApprovedResponse:
    """Approve a manual review. Request becomes visible to pharmacists."""
    result = ManualReviewService(db).approve(review_id, admin)
    return ManualReviewApprovedResponse(**result)


@router.post(
    "/{review_id}/approve-with-edit",
    response_model=ManualReviewApprovedResponse,
)
def manual_review_approve_with_edit(
    review_id: str,
    request: Request,
    image: UploadFile = File(...),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ManualReviewApprovedResponse:
    """Approve a manual review with an admin-edited crop image.

    The new image replaces the patient's manual crop.  Same validation
    as the patient upload (content type, extension, size, magic bytes,
    EXIF strip).
    """
    check_upload_size(request, image)
    result = ManualReviewService(db).approve_with_edit(
        review_id, admin, image
    )
    return ManualReviewApprovedResponse(**result)


@router.post(
    "/{review_id}/redact",
    response_model=ManualReviewRedactResponse,
)
def manual_review_redact(
    review_id: str,
    request: Request,
    image: UploadFile = File(...),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ManualReviewRedactResponse:
    """Replace the request's image with an admin-redacted version.

    The original file is deleted (best-effort, post-commit) and the
    audit trail records the swap. Status stays
    ``pending_manual_review`` — the admin still has to Approve or Reject
    after redacting.

    The redaction is irreversible; this is a separate workflow from
    ``approve-with-edit`` so the swap can happen on its own and the
    status flip can be its own deliberate click.
    """
    check_upload_size(request, image)
    result = ManualReviewService(db).redact(review_id, admin, image)
    return ManualReviewRedactResponse(**result)


@router.post("/{review_id}/reject", response_model=MessageResponse)
def manual_review_reject(
    review_id: str,
    body: RejectRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Reject a manual review.  Deletes the request and notifies the patient.

    Optional ``reason`` (free-text, max 500 chars) is stored in the audit
    log and included in the patient notification.
    """
    if body.reason and len(body.reason) > 500:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Reason must be at most 500 characters.",
        )
    ManualReviewService(db).reject(review_id, admin, reason=body.reason)
    return MessageResponse(message="Manual review rejected.")
