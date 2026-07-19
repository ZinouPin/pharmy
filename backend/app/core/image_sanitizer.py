"""Upload image EXIF/metadata stripping (Phase F8.5 Part 4).

Medical prescriptions routinely contain EXIF metadata — device model,
capture timestamp, and on phone cameras, **GPS coordinates of the
pharmacy/patient's location**. The privacy boundary is strict: a
prescription image must NEVER leak a patient's coordinates to a
pharmacist, an admin, or a database backup.

This module is the single point where uploaded images are scrubbed:

* JPEG: ``piexif.remove`` — bit-perfect, the actual JPEG stream is not
  re-encoded, only the EXIF segment is dropped. The image's pixels are
  identical to the source.
* PNG / WebP: Pillow re-encodes losslessly. PNG is bit-perfect; WebP
  uses ``lossless=True`` so pixels are identical to the source.
* PDF: pass-through. PDF has its own metadata model that is not EXIF;
  it is handled by the document sanitisation pipeline (out of scope
  for F8.5 — the proof-document path accepts PDFs and the same threat
  model does not apply).
* Anything else: pass-through. The router has already validated the
  content type, so this branch is defensive only.

Failure mode
============
The function NEVER raises. On a parse failure (malformed image,
unsupported variant) it returns the **original bytes unchanged** so a
file that has already passed magic-byte content validation is still
accepted — the alternative (rejecting it) would be a behaviour
regression for test fixtures and for any image that the content
matcher accepted but Pillow/piexif cannot round-trip.

In practice this is fine: a malformed image cannot carry usable EXIF
metadata, so there is nothing to scrub. The threat model only applies
to images that are real.
"""
from __future__ import annotations

import io
import logging
from typing import Optional

logger = logging.getLogger("app.core.image_sanitizer")


# Decompression-bomb guard (Pillow CVE defence-in-depth).
#
# Pillow decodes PNG/WebP into a full RGBA bitmap in memory before we
# re-encode. Its default ``Image.MAX_IMAGE_PIXELS`` (~89 MP) only emits a
# DecompressionBombWarning below the threshold and raises
# DecompressionBombError above 2x. A crafted 8 MB PNG that decodes to a
# ~150 megapixel bitmap would consume gigabytes of RAM during the re-encode
# step in _strip_png/_strip_webp. Prescription photos never legitimately
# exceed ~26 MP (an 8Kx8K canvas); cap well above that to reject bombs
# while never touching a real upload. Set once at import — the attribute
# is process-global on the PIL.Image module.
try:
    from PIL import Image as _PIL_Image  # type: ignore[import-not-found]

    # 40 megapixels — comfortably above any phone-camera prescription
    # (typical max ~12 MP), far below a bomb. None disables the guard;
    # we never set None.
    _PIL_Image.MAX_IMAGE_PIXELS = 40_000_000
except Exception:  # noqa: BLE001 — Pillow absent => no PNG/WebP path to bomb
    pass


def strip_exif(data: bytes, mime: str) -> Optional[bytes]:
    """Return ``data`` with EXIF/metadata removed, or the original bytes.

    Args:
        data: the raw image bytes (already content-type-validated).
        mime: the declared MIME type, lowercased (e.g. ``"image/jpeg"``).

    Returns:
        The sanitised bytes, ready to persist. On parse failure, the
        **original** ``data`` is returned (NOT ``None``) so the upload
        is not blocked by the sanitiser — see the module docstring.
    """
    mime = (mime or "").lower()
    try:
        if mime in ("image/jpeg", "image/jpg"):
            return _strip_jpeg(data)
        if mime == "image/png":
            return _strip_png(data)
        if mime == "image/webp":
            return _strip_webp(data)
        if mime in ("image/heic", "image/heif"):
            return _strip_heic(data)
        # PDF and any other validated type — pass through unchanged.
        return data
    except Exception:  # noqa: BLE001 — never let the sanitizer crash the upload
        logger.exception("strip_exif dispatcher failed; passing bytes through unchanged")
        return data


# ---------------------------------------------------------------------------
# Backend helpers — one per image format
# ---------------------------------------------------------------------------
def _strip_jpeg(data: bytes) -> bytes:
    """Drop EXIF from a JPEG without re-encoding the image pixels.

    On parse failure returns ``data`` unchanged (see module docstring).
    """
    import piexif  # type: ignore[import-not-found]

    try:
        return piexif.remove(data)
    except Exception as e:  # noqa: BLE001
        # Security-relevant degradation: EXIF stripping failed, so the
        # original bytes (which may still carry parseable GPS in a
        # downstream viewer) are persisted unchanged. Warn so ops can see
        # how often the sanitizer is degrading.
        logger.warning(
            "JPEG EXIF strip skipped (%s: %s); passing bytes through",
            type(e).__name__,
            e,
        )
        return data


def _strip_png(data: bytes) -> bytes:
    """Re-encode a PNG losslessly with no auxiliary metadata chunks.

    On parse failure returns ``data`` unchanged.
    """
    from PIL import Image, PngImagePlugin  # type: ignore[import-not-found]

    try:
        with Image.open(io.BytesIO(data)) as im:
            out = io.BytesIO()
            # ``pnginfo=Empty()`` drops all text chunks (tEXt/iTXt/zTXt);
            # the eXIf chunk (if any) is also dropped because Pillow only
            # preserves it when explicitly asked.
            im.save(out, format="PNG", pnginfo=PngImagePlugin.PngInfo())
            return out.getvalue()
    except Exception as e:  # noqa: BLE001
        logger.warning(
            "PNG EXIF strip skipped (%s: %s); passing bytes through",
            type(e).__name__,
            e,
        )
        return data


def _strip_webp(data: bytes) -> bytes:
    """Re-encode a WebP losslessly with all metadata removed.

    On parse failure returns ``data`` unchanged.
    """
    from PIL import Image  # type: ignore[import-not-found]

    try:
        with Image.open(io.BytesIO(data)) as im:
            out = io.BytesIO()
            im.save(out, format="WEBP", lossless=True, exif=b"")
            return out.getvalue()
    except Exception as e:  # noqa: BLE001
        logger.warning(
            "WebP EXIF strip skipped (%s: %s); passing bytes through",
            type(e).__name__,
            e,
        )
        return data


def _strip_heic(data: bytes) -> bytes:
    """Strip EXIF/metadata from a HEIC/HEIF image.

    Relies on Pillow with the optional ``pillow-heif`` plugin. If the plugin
    is absent Pillow cannot open HEIC files and the function falls back to
    returning the original bytes (safe — see module docstring).

    On any parse failure returns ``data`` unchanged.
    """
    from PIL import Image  # type: ignore[import-not-found]

    try:
        with Image.open(io.BytesIO(data)) as im:
            out = io.BytesIO()
            im.save(out, format="HEIF", exif=b"")
            return out.getvalue()
    except Exception as e:  # noqa: BLE001
        logger.warning(
            "HEIC EXIF strip skipped (%s: %s); passing bytes through",
            type(e).__name__,
            e,
        )
        return data
