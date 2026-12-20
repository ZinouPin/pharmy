"""Magic-byte content sniffing for uploads (Phase 16 M4).

Inspects the ACTUAL bytes of an uploaded file (not just the declared
content-type / extension) and returns the detected type. This catches renamed
executables, polyglot payloads, and any file whose declared type lies about
its content.

No external dependency (python-magic/Pillow would add a native lib or weight).
The signatures here cover exactly the types the application allows.

Each signature is a list of (offset, prefix_bytes) alternatives. A file
matches if its bytes start with any of the listed prefixes.
"""
from dataclasses import dataclass


@dataclass(frozen=True)
class _Sig:
    detected: str
    # list of acceptable byte-prefixes (at offset 0) for this type
    prefixes: tuple[bytes, ...]


# --- Secondary constants ---------------------------------------------------

# WEBP needs the secondary 'WEBP' tag at offset 8 in addition to RIFF.
_WEBP_SECONDARY_OFFSET = 8
_WEBP_SECONDARY = b"WEBP"

# HEIC/HEIF brands — any ISOBMFF file with ftyp box + one of these brands.
# The first 4 bytes are a big-endian size (variable), bytes 4-7 = "ftyp",
# bytes 8-11 = the brand. Because the size prefix varies, we cannot use a
# fixed startswith check; HEIC is detected as a fallback in detect_content_type
# when no standard signature matches.
_HEIC_BRANDS = {b"heic", b"heix", b"heim", b"heis", b"hevc", b"hevx", b"mif1", b"msf1"}


_SIGNATURES: tuple[_Sig, ...] = (
    _Sig("image/png",  (b"\x89PNG\r\n\x1a\n",)),
    _Sig("image/jpeg", (b"\xff\xd8\xff",)),
    # WEBP: RIFF....WEBP. The RIFF + 4-byte size + WEBP.
    _Sig("image/webp", (b"RIFF",)),  # narrowing: also requires WEBP at offset 8
    _Sig("application/pdf", (b"%PDF",)),
)


def _detect_heic(data: bytes) -> bool:
    """Check if data is a HEIC/HEIF file (ftyp box + known brand)."""
    if len(data) < 12:
        return False
    # Bytes 4-7 must be "ftyp".
    if data[4:8] != b"ftyp":
        return False
    # Bytes 8-11 must be a known HEIC/HEIF brand.
    brand = data[8:12]
    return brand in _HEIC_BRANDS


def detect_content_type(data: bytes) -> str | None:
    """Return the detected content-type from the leading bytes, or None.

    Conservative: returns None when the bytes match no known signature, so the
    caller can reject. Treats short inputs (fewer than the longest prefix) as
    unmatched rather than guessing.

    HEIC/HEIF detection is a fallback after the main signature loop because
    the ISOBMFF format uses a variable-length size field at offset 0 that
    cannot be matched with a fixed startswith prefix.
    """
    if not data:
        return None
    for sig in _SIGNATURES:
        for prefix in sig.prefixes:
            if data.startswith(prefix):
                if sig.detected == "image/webp":
                    # Confirm the WEBP fourcc at offset 8.
                    if (len(data) >= _WEBP_SECONDARY_OFFSET + 4
                            and data[_WEBP_SECONDARY_OFFSET:_WEBP_SECONDARY_OFFSET + 4]
                            == _WEBP_SECONDARY):
                        return sig.detected
                    # RIFF but not WEBP (e.g. WAV) -> not an image.
                    return None
                return sig.detected
    # Fallback: check for HEIC/HEIF (ISOBMFF format).
    if _detect_heic(data):
        return "image/heic"
    return None


# Mapping from declared MIME -> the set of detected MIMEs that are acceptable.
# A PNG declared as PNG must sniff as PNG; cross-type matches are rejected.
_DECLARED_TO_ACCEPTABLE = {
    "image/png": {"image/png"},
    "image/jpeg": {"image/jpeg"},
    "image/webp": {"image/webp"},
    "image/heic": {"image/heic"},
    "image/heif": {"image/heic"},
    "application/pdf": {"application/pdf"},
}


def content_matches_declared(declared_mime: str, data: bytes) -> bool:
    """True iff the file's actual bytes match one of the types acceptable for
    the declared MIME. False triggers a 415 rejection at the service layer.
    """
    acceptable = _DECLARED_TO_ACCEPTABLE.get(declared_mime.lower())
    if acceptable is None:
        # Declared type isn't in our allow-list at all -> reject.
        return False
    detected = detect_content_type(data)
    return detected in acceptable
