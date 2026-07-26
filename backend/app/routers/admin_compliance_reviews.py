import uuid

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile, status
from fastapi.responses import FileResponse, JSONResponse
from sqlalchemy.orm import Session

from app.api.deps import get_current_admin
from app.core.upload_validation import check_upload_size
from app.database.session import get_db
from app.models.user import User
from app.schemas.compliance_review import (
    ComplianceReviewApprovedResponse,
    ComplianceReviewDetail,
    ComplianceReviewListResponse,
    ComplianceReviewListItem,
    ComplianceReviewRedactResponse,
    RejectRequest,
)
from app.schemas.admin import MessageResponse
from app.services.compliance_review_service import ComplianceReviewService

router = APIRouter(prefix="/admin/compliance-reviews", tags=["admin"])


@router.get("", response_model=ComplianceReviewListResponse)
def list_compliance_reviews(
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ComplianceReviewListResponse:
    """List pending compliance reviews, oldest first."""
    svc = ComplianceReviewService(db)
    items, total = svc.list_pending(skip=offset, limit=limit)
    return ComplianceReviewListResponse(
        items=[ComplianceReviewListItem(**i) for i in items],
        total=total,
    )


@router.get("/{review_id}", response_model=ComplianceReviewDetail)
def get_compliance_review_detail(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ComplianceReviewDetail:
    """Get compliance review detail (acquires the review lock)."""
    svc = ComplianceReviewService(db)
    detail = svc.get_detail(review_id, admin)
    db.commit()
    return ComplianceReviewDetail(**detail)


@router.get("/{review_id}/image")
def get_compliance_review_image(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
):
    """Serve the prescription image for the compliance review (admin only)."""
    from app.core.storage import get_storage, open_to_tempfile

    svc = ComplianceReviewService(db)
    detail = svc.get_detail(review_id, admin)
    db.commit()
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
def compliance_review_heartbeat(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> dict:
    """Renew the review lock for the current admin."""
    svc = ComplianceReviewService(db)
    result = svc.heartbeat(review_id, admin)
    db.commit()
    return result


@router.post("/{review_id}/cancel-review", response_model=MessageResponse)
def compliance_review_cancel(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Release the review lock."""
    ComplianceReviewService(db).cancel_review(review_id, admin)
    db.commit()
    return MessageResponse(message="Review cancelled.")


@router.post("/{review_id}/approve", response_model=ComplianceReviewApprovedResponse)
def compliance_review_approve(
    review_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ComplianceReviewApprovedResponse:
    """Approve a compliance review. Request becomes visible to pharmacists."""
    result = ComplianceReviewService(db).approve(review_id, admin)
    return ComplianceReviewApprovedResponse(**result)


@router.post(
    "/{review_id}/redact",
    response_model=ComplianceReviewRedactResponse,
)
def compliance_review_redact(
    review_id: str,
    request: Request,
    image: UploadFile = File(...),
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> ComplianceReviewRedactResponse:
    """Replace the request's image with an admin-redacted version."""
    check_upload_size(request, image)
    result = ComplianceReviewService(db).redact(review_id, admin, image)
    return ComplianceReviewRedactResponse(**result)


@router.post("/{review_id}/reject", response_model=MessageResponse)
def compliance_review_reject(
    review_id: str,
    body: RejectRequest,
    db: Session = Depends(get_db),
    admin: User = Depends(get_current_admin),
) -> MessageResponse:
    """Reject a compliance review. Deletes the request and notifies the patient."""
    if body.reason and len(body.reason) > 500:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Reason must be at most 500 characters.",
        )
    ComplianceReviewService(db).reject(review_id, admin, reason=body.reason)
    return MessageResponse(message="Compliance review rejected.")
