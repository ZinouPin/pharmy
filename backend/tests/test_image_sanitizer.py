"""Tests for ``app.core.image_sanitizer`` — capability flags, warn-once
deduplication, EXIF-stripping correctness, and parse-failure handling.

Because the module-level capability flags are set at import time, tests
that simulate a missing dependency use ``monkeypatch`` on the already-
imported module rather than re-importing.
"""

from __future__ import annotations

import io
import logging

import pytest

from app.core import image_sanitizer

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def _make_jpeg_with_gps() -> bytes:
    """Return a minimal 1×1 JPEG with embedded GPS coordinates."""
    from PIL import Image

    im = Image.new("RGB", (1, 1), (0, 0, 0))
    buf = io.BytesIO()
    im.save(buf, format="JPEG")
    jpeg_bytes = buf.getvalue()

    import piexif

    gps_data = {
        piexif.GPSIFD.GPSLatitudeRef: "N",
        piexif.GPSIFD.GPSLatitude: ((36, 1), (45, 1), (0, 1)),
        piexif.GPSIFD.GPSLongitudeRef: "E",
        piexif.GPSIFD.GPSLongitude: ((3, 1), (3, 1), (0, 1)),
    }
    exif_bytes = piexif.dump({"GPS": gps_data})
    out = io.BytesIO()
    piexif.insert(exif_bytes, jpeg_bytes, out)
    return out.getvalue()


def _garbage_jpeg() -> bytes:
    """Bytes that start with the JPEG magic but are not a valid image."""
    return b"\xff\xd8\xff\xee" + b"\x00" * 100


# ---------------------------------------------------------------------------
# sanity
# ---------------------------------------------------------------------------


def test_get_capabilities_returns_expected_keys():
    caps = image_sanitizer.get_capabilities()
    assert isinstance(caps, dict)
    assert set(caps.keys()) == {"jpeg", "png", "webp", "heic"}
    for v in caps.values():
        assert isinstance(v, bool)


# ---------------------------------------------------------------------------
# JPEG — happy path (real EXIF stripping)
# ---------------------------------------------------------------------------


def test_strip_jpeg_removes_gps():
    jpeg_with_gps = _make_jpeg_with_gps()

    # Verify GPS IS present before stripping.
    import piexif

    before = piexif.load(jpeg_with_gps)
    assert before.get("GPS"), "test helper did not embed GPS data"

    stripped = image_sanitizer.strip_exif(jpeg_with_gps, "image/jpeg")
    assert stripped is not None

    after = piexif.load(stripped)
    assert not after.get("GPS"), "GPS data survived strip_exif"


# ---------------------------------------------------------------------------
# JPEG — missing dependency degrades gracefully (warn-once)
# ---------------------------------------------------------------------------


def test_jpeg_missing_dep_returns_original_bytes(monkeypatch):
    monkeypatch.setattr(image_sanitizer, "_HAS_JPEG_EXIF", False)
    monkeypatch.setattr(image_sanitizer, "_warned_once", set())

    data = _make_jpeg_with_gps()
    result = image_sanitizer.strip_exif(data, "image/jpeg")
    assert result is data, "should return the same object on degraded path"


def test_jpeg_missing_dep_warns_only_once(caplog, monkeypatch):
    monkeypatch.setattr(image_sanitizer, "_HAS_JPEG_EXIF", False)
    monkeypatch.setattr(image_sanitizer, "_warned_once", set())

    caplog.set_level(logging.WARNING, logger="app.core.image_sanitizer")

    data = b"\xff\xd8\xff\xe0" + b"\x00" * 50
    image_sanitizer.strip_exif(data, "image/jpeg")
    image_sanitizer.strip_exif(data, "image/jpeg")

    jpeg_warnings = [
        r for r in caplog.records
        if r.name == "app.core.image_sanitizer"
        and r.levelno == logging.WARNING
        and "DISABLED" in r.getMessage()
    ]
    assert len(jpeg_warnings) == 1, (
        f"expected 1 DISABLED warning, got {len(jpeg_warnings)}"
    )


# ---------------------------------------------------------------------------
# JPEG — parse failure per-upload (not deduplicated)
# ---------------------------------------------------------------------------


def test_jpeg_parse_failure_logs_every_upload(caplog, monkeypatch):
    monkeypatch.setattr(image_sanitizer, "_warned_once", set())

    caplog.set_level(logging.WARNING, logger="app.core.image_sanitizer")

    garbage = _garbage_jpeg()
    image_sanitizer.strip_exif(garbage, "image/jpeg")
    image_sanitizer.strip_exif(garbage, "image/jpeg")

    parse_warnings = [
        r for r in caplog.records
        if r.name == "app.core.image_sanitizer"
        and r.levelno == logging.WARNING
        and "JPEG EXIF strip skipped" in r.getMessage()
    ]
    assert len(parse_warnings) == 2, (
        f"expected 2 parse-failure warnings (one per upload), "
        f"got {len(parse_warnings)}"
    )


# ---------------------------------------------------------------------------
# Dispatcher — unsupported MIME passes through
# ---------------------------------------------------------------------------


def test_strip_exif_passes_through_unknown_mime():
    data = b"some bytes"
    result = image_sanitizer.strip_exif(data, "application/pdf")
    assert result is data


def test_strip_exif_passes_through_none_mime():
    data = b"some bytes"
    result = image_sanitizer.strip_exif(data, None)  # type: ignore[arg-type]
    assert result is data
