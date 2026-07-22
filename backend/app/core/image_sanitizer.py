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
* HEIC / HEIF: Pillow + ``pillow-heif`` plugin. Re-encoded with
  ``exif=b""`` to strip metadata.
* PDF: pass-through. PDF has its own metadata model that is not EXIF;
  it is handled by the document sanitisation pipeline (out of scope
  for F8.5 — the proof-document path accepts PDFs and the same threat
  model does not apply).
* Anything else: pass-through. The router has already validated the
  content type, so this branch is defensive only.

Capability flags
================
At import time the module checks which dependencies are present:
``piexif`` (JPEG), ``Pillow`` (PNG / WebP), and
``pillow-heif`` (HEIC/HEIF). If a dependency is missing, the
corresponding format is degraded: the sanitizer logs a single WARNING
on first use (not one per upload) and passes the original bytes through
unchanged. Call ``get_capabilities()`` to inspect the state at runtime;
the application startup hook in ``main.py`` uses this to log a
degraded-mode banner.

Parse failures (malformed image, unsupported variant that the library
cannot round-trip) are handled differently: a per-upload WARNING is
logged, distinguishing them from the missing-dependency case.

Failure mode
============
The function NEVER raises. On any failure it returns the **original
bytes unchanged** so a file that has already passed magic-byte content
validation is still accepted — the alternative (rejecting it) would be a
behaviour regression for test fixtures and for any image that the
content matcher accepted but the library cannot round-trip.
"""
from __future__ import annotations

import io
import logging
from typing import Optional

from app.core.metrics import image_sanitizer_failures_total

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


# ---------------------------------------------------------------------------
# Capability flags — checked once at import time.
# ---------------------------------------------------------------------------
# Each flag is True only if the dependencies for that format are importable.

_HAS_JPEG_EXIF: bool
_PILLOW_AVAILABLE: bool
_HAS_HEIC: bool

try:
    import piexif  # type: ignore[import-not-found]

    _HAS_JPEG_EXIF = True
except ImportError:
    piexif = None  # type: ignore[assignment]
    _HAS_JPEG_EXIF = False

try:
    from PIL import Image as _PIL_Image2  # type: ignore[import-not-found]

    _PILLOW_AVAILABLE = True
except ImportError:
    _PILLOW_AVAILABLE = False

try:
    from PIL import Image as _PIL_Image3  # type: ignore[import-not-found]
    import pillow_heif  # type: ignore[import-not-found] — registers the HEIF plugin on import

    _HAS_HEIC = True
except ImportError:
    _HAS_HEIC = False

# Warn-once cache: a set of format names already warned.
_warned_once: set[str] = set()


def _warn_once(format_name: str) -> None:
    """Log one WARNING per process for a missing dependency."""
    if format_name not in _warned_once:
        _warned_once.add(format_name)
        logger.warning(
            "image_sanitizer: %s EXIF/metadata stripping DISABLED — "
            "required dependency missing. Metadata (including GPS) will "
            "NOT be stripped for this format.",
            format_name,
        )


def get_capabilities() -> dict[str, bool]:
    """Return a dict per format indicating whether sanitisation is active.

    Keys: ``"jpeg"``, ``"png"``, ``"webp"``, ``"heic"``.
    """
    return {
        "jpeg": _HAS_JPEG_EXIF,
        "png": _PILLOW_AVAILABLE,
        "webp": _PILLOW_AVAILABLE,
        "heic": _HAS_HEIC,
    }


# ---------------------------------------------------------------------------
# Public entry point
# ---------------------------------------------------------------------------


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
            if not _HAS_JPEG_EXIF:
                _warn_once("jpeg")
                return data
            return _strip_jpeg(data)
        if mime == "image/png":
            if not _PILLOW_AVAILABLE:
                _warn_once("png")
                return data
            return _strip_png(data)
        if mime == "image/webp":
            if not _PILLOW_AVAILABLE:
                _warn_once("webp")
                return data
            return _strip_webp(data)
        if mime in ("image/heic", "image/heif"):
            if not _HAS_HEIC:
                _warn_once("heic")
                return data
            return _strip_heic(data)
        # PDF and any other validated type — pass through unchanged.
        return data
    except Exception:  # noqa: BLE001 — never let the sanitizer crash the upload
        logger.exception(
            "strip_exif dispatcher failed unexpectedly; "
            "passing bytes through unchanged"
        )
        try:
            image_sanitizer_failures_total.labels(format="dispatcher").inc()
        except Exception:  # noqa: BLE001 — metrics must never break uploads
            pass
        return data


# ---------------------------------------------------------------------------
# Backend helpers — one per image format
# ---------------------------------------------------------------------------


def _strip_jpeg(data: bytes) -> bytes:
    """Drop EXIF from a JPEG without re-encoding the image pixels.

    On parse failure returns ``data`` unchanged (see module docstring).
    """
    try:
        out = io.BytesIO()
        piexif.remove(data, out)
        return out.getvalue()
    except Exception as e:  # noqa: BLE001
        logger.warning(
            "JPEG EXIF strip skipped (%s: %s); passing bytes through",
            type(e).__name__,
            e,
        )
        try:
            image_sanitizer_failures_total.labels(format="jpeg").inc()
        except Exception:  # noqa: BLE001 — metrics must never break uploads
            pass
        return data


def _strip_png(data: bytes) -> bytes:
    """Re-encode a PNG losslessly with no auxiliary metadata chunks.

    On parse failure returns ``data`` unchanged.
    """
    from PIL import Image, PngImagePlugin  # type: ignore[import-not-found]

    try:
        with Image.open(io.BytesIO(data)) as im:
            out = io.BytesIO()
            im.save(out, format="PNG", pnginfo=PngImagePlugin.PngInfo())
            return out.getvalue()
    except Exception as e:  # noqa: BLE001
        logger.warning(
            "PNG EXIF strip skipped (%s: %s); passing bytes through",
            type(e).__name__,
            e,
        )
        try:
            image_sanitizer_failures_total.labels(format="png").inc()
        except Exception:  # noqa: BLE001 — metrics must never break uploads
            pass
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
        try:
            image_sanitizer_failures_total.labels(format="webp").inc()
        except Exception:  # noqa: BLE001 — metrics must never break uploads
            pass
        return data


def _strip_heic(data: bytes) -> bytes:
    """Strip EXIF/metadata from a HEIC/HEIF image.

    Relies on Pillow with the optional ``pillow-heif`` plugin. If the plugin
    is absent (detected at import time via ``_HAS_HEIC``) the caller skips
    this helper entirely and passes bytes through — no per-upload log noise.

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
        try:
            image_sanitizer_failures_total.labels(format="heic").inc()
        except Exception:  # noqa: BLE001 — metrics must never break uploads
            pass
        return data
