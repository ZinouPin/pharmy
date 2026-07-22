"""Upload size validation.

Centralises the Content-Length check that every file-upload endpoint must
perform before reading the file body.  This keeps the size limit consistent
and avoids duplicating the check in every route handler.
"""
import logging

from fastapi import HTTPException, Request, UploadFile, status

from app.core.config import settings

logger = logging.getLogger(__name__)


def check_upload_size(request: Request, file: UploadFile) -> None:
    """Reject with 413 if the upload exceeds ``MAX_UPLOAD_SIZE``.

    Checks the ``Content-Length`` header as a fast pre-filter (avoids
    reading the body).  If the header is absent (chunked encoding) the
    check is skipped — nginx's ``client_max_body_size`` is the last line
    of defence in production.

    Call this at the top of every route that accepts a file upload.
    """
    content_length = request.headers.get("content-length")
    if content_length is not None:
        try:
            size = int(content_length)
            if size > settings.MAX_UPLOAD_SIZE:
                logger.warning(
                    "upload rejected: size %d exceeds max %d",
                    size,
                    settings.MAX_UPLOAD_SIZE,
                )
                raise HTTPException(
                    status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                    detail=f"File too large. Maximum size is {settings.MAX_UPLOAD_SIZE // (1024*1024)} MB.",
                )
        except (ValueError, TypeError):
            pass
