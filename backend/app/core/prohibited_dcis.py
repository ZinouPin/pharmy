"""Single source of truth for prohibited DCI list (Medication mode only).

The list is authoritative for the server-side Medication prohibited-DCI business
rule. It contains exactly the 16 DCIs that Pharmy does not accept, stored
normalized (lowercased, trimmed, single-spaced). All checks must go through
``is_prohibited_dci`` / ``normalize_dci`` — never copy the raw list elsewhere.

Prescription mode is NEVER affected by this list.
"""
from __future__ import annotations

import re

# Raw list as specified in the product requirement — 16 entries, lowercased
# for readability but normalized at import time for comparison.
_RAW_PROHIBITED_DCIS: list[str] = [
    "pregabaline",
    "tramadol",
    "trihexyphenidyle",
    "clonazepam",
    "zolpidem",
    "buprenorphine",
    "clorazepate dipotassique",
    "midazolam",
    "bromazepam",
    "phenobarbital",
    "lorazepam",
    "prazepam",
    "chlordiazepoxide",
    "diazepam",
    "flunitrazepam",
    "nitrazepam",
]

_WHITESPACE_RE = re.compile(r"\s+")


def normalize_dci(dci: str) -> str:
    """Normalize a DCI string for comparison.

    - Strip leading/trailing whitespace
    - Lowercase (case-insensitive per requirement)
    - Collapse internal whitespace to single space
    - No aggressive fuzzy matching (e.g., no accent stripping, no substring)

    Examples:
        " Diazepam " -> "diazepam"
        "DIAZEPAM" -> "diazepam"
        "clorazepate   dipotassique " -> "clorazepate dipotassique"
    """
    if not isinstance(dci, str):
        return ""
    # Strip and lower, then collapse whitespace. Keep only a-z, spaces, and
    # hyphens? But we keep as-is for exact match — the prohibited list uses
    # only a-z and spaces, so normalization is minimal.
    s = dci.strip().lower()
    s = _WHITESPACE_RE.sub(" ", s)
    return s


# Normalized authoritative set — single source of truth.
PROHIBITED_DCIS: frozenset[str] = frozenset(normalize_dci(x) for x in _RAW_PROHIBITED_DCIS)

# Also expose a set of normalized strings for direct use in tests/docs.
# This is the same as PROHIBITED_DCIS, kept for explicit re-export.
__all__ = ["PROHIBITED_DCIS", "normalize_dci", "is_prohibited_dci"]


def is_prohibited_dci(dci: str) -> bool:
    """Return True iff the normalized DCI is in the prohibited set.

    Handles comma/slash/plus separated multi-DCI strings by checking each
    component. If any component matches a prohibited DCI, the whole
    medication is considered prohibited (fail-closed for combination products).

    - "diazepam" -> True
    - " Diazepam " -> True (normalization)
    - "paracetamol, diazepam" -> True (one component matches)
    - "paracetamol" -> False
    - "UNKNOWN" or "" -> False
    """
    if not dci or not isinstance(dci, str):
        return False
    # Quick exact check first (covers most single-DCI cases and the
    # already-normalized path without splitting).
    norm = normalize_dci(dci)
    if not norm or norm == "unknown":
        return False
    if norm in PROHIBITED_DCIS:
        return True
    # Handle combination products: split on common separators and check
    # each DCI component individually. We split on comma, slash, plus,
    # semicolon, and pipe. We do NOT do substring matching.
    for sep in [",", "/", "+", ";", "|"]:
        if sep in norm:
            parts = [normalize_dci(p) for p in norm.split(sep)]
            if any(p in PROHIBITED_DCIS for p in parts):
                return True
    return False
