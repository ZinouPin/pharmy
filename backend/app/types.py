"""Shared type aliases for the medication-request domain.

Centralises the request-type literal so the model, schemas, services, and
router can all import from a single location. The string values are the
on-the-wire contract; renaming requires a migration AND a coordinated
client release.
"""
from typing import Literal


#: Allowed values for ``medication_requests.request_type``.
#: - ``prescription``: today's behaviour (OCR + redaction + optional manual
#:   review). Default for every legacy row.
#: - ``medication``: a photo of an actual medication product, validated
#:   server-side by an AI call. No OCR, no redaction, no manual review.
RequestType = Literal["prescription", "medication"]

#: Canonical Python-side default. The DB column has the same server default.
REQUEST_TYPE_DEFAULT: RequestType = "prescription"

#: Frozen set for O(1) validation in the router + service layer.
REQUEST_TYPES: frozenset[str] = frozenset({"prescription", "medication"})
