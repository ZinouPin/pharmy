"""Public metadata endpoints.

These are the few endpoints that are exposed to unauthenticated callers
because they describe the platform itself (no PII, no per-tenant data).
The current entry is the canonical Algeria wilaya list, used by the
pharmacist registration form and the patient new-request form to render
the multi-select.
"""
from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.core.algeria import WILAYAS

router = APIRouter(prefix="/meta", tags=["meta"])


@router.get("/wilayas", include_in_schema=False)
def list_wilayas() -> JSONResponse:
    """Return the canonical wilaya list.

    Response is cached for 24h so a flood of form renders doesn't hit
    Python — the payload is small (~3KB JSON) and changes never at
    runtime.
    """
    payload = {
        "items": [
            {"code": w.code, "name_fr": w.name_fr, "region": w.region}
            for w in WILAYAS
        ],
    }
    return JSONResponse(
        content=payload,
        headers={"Cache-Control": "public, max-age=86400"},
    )
