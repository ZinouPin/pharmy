"""Single source of truth for prohibited DCI list (Medication mode only).

The list is authoritative for the server-side Medication prohibited-DCI business
rule. It contains exactly the 16 DCIs that Pharmy does not accept, stored
normalized (lowercased, trimmed, single-spaced). All checks must go through
``is_prohibited_dci`` / ``normalize_dci`` — never copy the raw list elsewhere.

Prescription mode is NEVER affected by this list.
"""
from __future__ import annotations

import re
import unicodedata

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


def _strip_accents(s: str) -> str:
    """Strip combining diacritics (é → e, è → e) for accent-insensitive compare."""
    return "".join(
        c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
    )


def normalize_dci(dci: str) -> str:
    """Normalize a DCI string for comparison.

    - Strip leading/trailing whitespace
    - Lowercase (case-insensitive per requirement)
    - Strip accents (bromazépam → bromazepam) — boxes often print with accents
    - Collapse internal whitespace to single space
    - Remove surrounding punctuation but keep internal hyphens/spaces

    Examples:
        " Diazepam " -> "diazepam"
        "DIAZEPAM" -> "diazepam"
        "clorazepate   dipotassique " -> "clorazepate dipotassique"
        "Bromazépam 6 mg" -> "bromazepam 6 mg"
    """
    if not isinstance(dci, str):
        return ""
    s = dci.strip().lower()
    s = _strip_accents(s)
    s = _WHITESPACE_RE.sub(" ", s)
    # Strip surrounding punctuation/brackets but keep internal content
    s = s.strip(" \"'`()[]{}.,!?;:")
    return s.strip()


# Normalized authoritative set — single source of truth.
PROHIBITED_DCIS: frozenset[str] = frozenset(normalize_dci(x) for x in _RAW_PROHIBITED_DCIS)

# Language variants that the AI may return instead of the French DCI
# (Lyrica boxes show Pregabalin/PREGABALINA, not pregabaline). These are
# not added to _RAW_PROHIBITED_DCIS (which must stay exactly 16 per spec)
# but are treated as prohibited via alias check in is_prohibited_dci.
_PROHIBITED_ALIASES: frozenset[str] = frozenset(
    normalize_dci(x)
    for x in [
        "pregabalin",  # English INN for pregabaline (Lyrica EN box)
        "pregabalina",  # Spanish (Lyrica ES box: PREGABALINA)
        "trihexyphenidyl",  # English for trihexyphenidyle
        "clorazepate dipotassium",  # English for clorazepate dipotassique
    ]
)

# Generic trailing-vowel variants for all DCIs: French often adds 'e' vs English.
# e.g. pregabaline/pregabalin, trihexyphenidyle/trihexyphenidyl.
# We generate these on-the-fly in _strip_trailing_e_a so every DCI is covered,
# not just the 4 explicit aliases above.
def _strip_trailing_e_a(word: str) -> str:
    """Strip a trailing 'e' or 'a' (fr/en/es variation) if present."""
    if len(word) > 4 and word.endswith(("e", "a")):
        return word[:-1]
    return word


# Combined set for internal checks (includes aliases), but PROHIBITED_DCIS
# remains exactly 16 per spec for external / test assertions.
_ALL_PROHIBITED: frozenset[str] = PROHIBITED_DCIS | _PROHIBITED_ALIASES

# Also expose a set of normalized strings for direct use in tests/docs.
# This is the same as PROHIBITED_DCIS, kept for explicit re-export.
__all__ = ["PROHIBITED_DCIS", "normalize_dci", "is_prohibited_dci"]


def is_prohibited_dci(dci: str) -> bool:
    """Return True iff the normalized DCI is in the prohibited set.

    Handles:
    - Exact match after normalization
    - Comma/slash/plus separated multi-DCI strings
    - Substring with dosage/form: "bromazepam 6 mg" contains "bromazepam"
      (the AI often returns "bromazepam 6 mg" as printed on the box)
    - Accent-insensitive via normalize_dci

    If any component matches a prohibited DCI, the whole medication is
    considered prohibited (fail-closed for combination products).

    - "diazepam" -> True
    - " Diazepam " -> True (normalization)
    - "paracetamol, diazepam" -> True (one component matches)
    - "bromazepam 6 mg" -> True (contains prohibited as word)
    - "Bromazépam" -> True (accent stripped)
    - "paracetamol" -> False
    - "UNKNOWN" or "" -> False
    """
    if not dci or not isinstance(dci, str):
        return False
    norm = normalize_dci(dci)
    if not norm or norm == "unknown":
        return False
    if norm in _ALL_PROHIBITED:
        return True
    # Handle combination products: split on common separators and check
    # each DCI component individually. We split on comma, slash, plus,
    # semicolon, and pipe.
    for sep in [",", "/", "+", ";", "|"]:
        if sep in norm:
            parts = [normalize_dci(p) for p in norm.split(sep)]
            if any(p in _ALL_PROHIBITED for p in parts):
                return True
            # Also check each part via substring (for dosage inside part)
            if any(_contains_prohibited(p) for p in parts):
                return True
    # Substring word-boundary check: does the returned string contain any
    # prohibited DCI as a standalone word/phrase? Handles "bromazepam 6 mg"
    # or "Kietyl (bromazepam)".
    if _contains_prohibited(norm):
        return True
    return False


def _contains_prohibited(norm: str) -> bool:
    """Check if normalized string contains any prohibited DCI as a word/phrase.

    Applied to ALL 16 DCIs (plus aliases) so the AI cannot evade by
    returning a single word of a multi-word DCI (e.g. "clorazepate" for
    "clorazepate dipotassique") or a dosage-suffixed form
    ("bromazepam 6 mg"). Uses word boundaries to avoid false positives.
    """
    # Tokenize norm into words for word-level checks
    norm_words = set(re.findall(r"[a-z0-9]+", norm))
    # Also keep stripped variants of norm words for trailing e/a tolerance
    norm_words_stripped = { _strip_trailing_e_a(w) for w in norm_words }
    padded = f" {norm} "
    for prohibited in _ALL_PROHIBITED:
        if prohibited in norm:
            # Direct phrase substring — covers "clorazepate dipotassique" in
            # "clorazepate dipotassique 10 mg"
            if " " in prohibited:
                return True
            else:
                if f" {prohibited} " in padded or norm == prohibited or norm.startswith(prohibited + " ") or norm.endswith(" " + prohibited):
                    return True
                if re.search(rf"\b{re.escape(prohibited)}\b", norm):
                    return True
        # Word-level for multi-word DCIs: if any word of the prohibited
        # appears as a word in the AI output, consider it a match.
        # e.g. prohibited "clorazepate dipotassique" -> words ["clorazepate",
        # "dipotassique"]; AI returns "clorazepate 50mg" -> contains "clorazepate"
        if " " in prohibited:
            for w in prohibited.split():
                w_stripped = _strip_trailing_e_a(w)
                if w in norm_words or w_stripped in norm_words or w_stripped in norm_words_stripped:
                    return True
                # Also handle dipotassique/dipotassium variant via stripped
                if re.search(rf"\b{re.escape(w)}\b", norm) or re.search(rf"\b{re.escape(w_stripped)}\b", norm):
                    return True
        else:
            # Single-word: also check stripped variant (pregabaline vs pregabalin)
            p_stripped = _strip_trailing_e_a(prohibited)
            if p_stripped in norm_words or p_stripped in norm_words_stripped:
                return True
            if re.search(rf"\b{re.escape(prohibited)}\b", norm) or re.search(rf"\b{re.escape(p_stripped)}\b", norm):
                # Already handled above for single-word, but keep for alias tolerance
                if prohibited in norm or p_stripped in norm:
                    return True
    return False
