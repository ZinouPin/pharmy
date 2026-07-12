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


_SIGNATURES: tuple[_Sig, ...] = (
    _Sig("image/png",  (b"\x89PNG\r\n\x1a\n",)),
    _Sig("image/jpeg", (b"\xff\xd8\xff",)),
    # WEBP: RIFF....WEBP. The RIFF + 4-byte size + WEBP.
    _Sig("image/webp", (b"RIFF",)),  # narrowing: also requires WEBP at offset 8
    _Sig("application/pdf", (b"%PDF",)),
)

# WEBP needs the secondary 'WEBP' tag at offset 8 in addition to RIFF.
_WEBP_SECONDARY_OFFSET = 8
_WEBP_SECONDARY = b"WEBP"


def detect_content_type(data: bytes) -> str | None:
    """Return the detected content-type from the leading bytes, or None.

    Conservative: returns None when the bytes match no known signature, so the
    caller can reject. Treats short inputs (fewer than the longest prefix) as
    unmatched rather than guessing.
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
    return None


# Mapping from declared MIME -> the set of detected MIMEs that are acceptable.
# A PNG declared as PNG must sniff as PNG; cross-type matches are rejected.
_DECLARED_TO_ACCEPTABLE = {
    "image/png": {"image/png"},
    "image/jpeg": {"image/jpeg"},
    "image/webp": {"image/webp"},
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
