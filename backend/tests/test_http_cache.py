"""HTTP cache helper tests (ENG-014).

Unit tests cover the helper functions directly.
Integration tests verify 304/200 behaviour through the TestClient.
"""
from datetime import datetime, timezone
from unittest import mock

import pytest

from app.api.http_cache import (
    _check_etag,
    _check_last_modified,
    check_304,
    check_304_from_values,
    generate_etag,
    generate_etag_from_values,
    generate_last_modified,
    tag_response,
    tag_response_from_values,
)

# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


class DummyItem:
    """Minimal ORM-like object with a timestamp."""

    def __init__(self, created_at: datetime | None = None):
        self.created_at = created_at


# ---------------------------------------------------------------------------
# ETag generation
# ---------------------------------------------------------------------------

class TestGenerateEtag:
    def test_same_items_produce_same_etag(self):
        ts = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        items = [DummyItem(ts), DummyItem(ts)]
        assert generate_etag(items) == generate_etag(items)

    def test_different_timestamps_different_etags(self):
        items_a = [DummyItem(datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc))]
        items_b = [DummyItem(datetime(2025, 6, 2, 12, 0, 0, tzinfo=timezone.utc))]
        assert generate_etag(items_a) != generate_etag(items_b)

    def test_different_counts_different_etags(self):
        ts = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        items_a = [DummyItem(ts)]
        items_b = [DummyItem(ts), DummyItem(ts)]
        assert generate_etag(items_a) != generate_etag(items_b)

    def test_empty_list(self):
        assert generate_etag([]) is not None

    def test_items_without_timestamps(self):
        items = [DummyItem(None), DummyItem(None)]
        etag = generate_etag(items)
        assert etag is not None

    def test_items_mixed_timestamps(self):
        ts1 = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        ts2 = datetime(2025, 6, 2, 12, 0, 0, tzinfo=timezone.utc)
        items = [DummyItem(ts1), DummyItem(ts2)]
        etag = generate_etag(items)
        assert isinstance(etag, str)
        assert len(etag) == 16


# ---------------------------------------------------------------------------
# Last-Modified generation
# ---------------------------------------------------------------------------

class TestGenerateLastModified:
    def test_returns_rfc2822_date(self):
        ts = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        lm = generate_last_modified([DummyItem(ts)])
        assert lm is not None
        assert lm.endswith("GMT")

    def test_none_for_empty_list(self):
        assert generate_last_modified([]) is None

    def test_none_for_no_timestamps(self):
        assert generate_last_modified([DummyItem(None)]) is None

    def test_latest_timestamp_wins(self):
        ts1 = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        ts2 = datetime(2025, 6, 2, 12, 0, 0, tzinfo=timezone.utc)
        lm = generate_last_modified([DummyItem(ts1), DummyItem(ts2)])
        assert "02 Jun 2025" in lm  # latest date is in the string


# ---------------------------------------------------------------------------
# If-None-Match
# ---------------------------------------------------------------------------

class TestCheckEtag:
    def test_match(self):
        request = mock.MagicMock()
        request.headers = {"if-none-match": '"abc123"'}
        assert _check_etag(request, "abc123") is True

    def test_match_without_quotes(self):
        request = mock.MagicMock()
        request.headers = {"if-none-match": "abc123"}
        assert _check_etag(request, "abc123") is True

    def test_no_match(self):
        request = mock.MagicMock()
        request.headers = {"if-none-match": '"xyz"'}
        assert _check_etag(request, "abc123") is False

    def test_missing_header(self):
        request = mock.MagicMock()
        request.headers = {}
        assert _check_etag(request, "abc123") is False

    def test_empty_header(self):
        request = mock.MagicMock()
        request.headers = {"if-none-match": ""}
        assert _check_etag(request, "abc123") is False


# ---------------------------------------------------------------------------
# If-Modified-Since
# ---------------------------------------------------------------------------

class TestCheckLastModified:
    def test_fresh_data_returns_false(self):
        """Data modified AFTER If-Modified-Since → cache miss."""
        request = mock.MagicMock()
        request.headers = {
            "if-modified-since": "Sun, 01 Jun 2025 00:00:00 GMT"
        }
        last_modified = "Tue, 01 Jul 2025 00:00:00 GMT"
        assert _check_last_modified(request, last_modified) is False

    def test_stale_data_returns_true(self):
        """Data NOT modified since If-Modified-Since → cache hit."""
        request = mock.MagicMock()
        request.headers = {
            "if-modified-since": "Sun, 01 Jun 2025 00:00:00 GMT"
        }
        last_modified = "Sat, 31 May 2025 00:00:00 GMT"
        assert _check_last_modified(request, last_modified) is True

    def test_exact_same_time_returns_true(self):
        request = mock.MagicMock()
        request.headers = {
            "if-modified-since": "Sun, 01 Jun 2025 12:00:00 GMT"
        }
        last_modified = "Sun, 01 Jun 2025 12:00:00 GMT"
        assert _check_last_modified(request, last_modified) is True

    def test_missing_header_returns_false(self):
        request = mock.MagicMock()
        request.headers = {}
        assert _check_last_modified(request, "Sun, 01 Jun 2025 00:00:00 GMT") is False

    def test_malformed_header_returns_false(self):
        request = mock.MagicMock()
        request.headers = {"if-modified-since": "not-a-date"}
        assert _check_last_modified(request, "Sun, 01 Jun 2025 00:00:00 GMT") is False


# ---------------------------------------------------------------------------
# check_304
# ---------------------------------------------------------------------------

class TestCheck304:
    def test_etag_match_returns_304(self):
        request = mock.MagicMock()
        ts = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        items = [DummyItem(ts)]
        etag = generate_etag(items)
        request.headers = {"if-none-match": etag}
        result = check_304(request, items)
        assert result is not None
        assert result.status_code == 304

    def test_etag_mismatch_returns_none(self):
        request = mock.MagicMock()
        ts = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        items = [DummyItem(ts)]
        request.headers = {"if-none-match": '"wrong-etag"'}
        assert check_304(request, items) is None

    def test_empty_list_no_cache_headers_returns_none(self):
        request = mock.MagicMock()
        request.headers = {}
        assert check_304(request, []) is None

    def test_last_modified_hit_returns_304(self):
        request = mock.MagicMock()
        ts = datetime(2025, 5, 1, 12, 0, 0, tzinfo=timezone.utc)
        items = [DummyItem(ts)]
        request.headers = {
            "if-modified-since": "Sun, 01 Jun 2025 00:00:00 GMT"
        }
        result = check_304(request, items)
        assert result is not None
        assert result.status_code == 304

    def test_last_modified_miss_returns_none(self):
        request = mock.MagicMock()
        ts = datetime(2025, 7, 1, 12, 0, 0, tzinfo=timezone.utc)
        items = [DummyItem(ts)]
        request.headers = {
            "if-modified-since": "Sun, 01 Jun 2025 00:00:00 GMT"
        }
        assert check_304(request, items) is None


# ---------------------------------------------------------------------------
# tag_response
# ---------------------------------------------------------------------------

class TestTagResponse:
    def test_sets_etag_and_last_modified(self):
        response = mock.MagicMock()
        response.headers = {}
        ts = datetime(2025, 6, 1, 12, 0, 0, tzinfo=timezone.utc)
        tag_response(response, [DummyItem(ts)])
        assert "ETag" in response.headers
        assert "Last-Modified" in response.headers

    def test_empty_list_sets_etag_no_last_modified(self):
        response = mock.MagicMock()
        response.headers = {}
        tag_response(response, [])
        assert "ETag" in response.headers
        assert "Last-Modified" not in response.headers


# ---------------------------------------------------------------------------
# generate_etag_from_values
# ---------------------------------------------------------------------------

class TestGenerateEtagFromValues:
    def test_consistent_output(self):
        v1 = {"a": 1, "b": 2}
        v2 = {"b": 2, "a": 1}
        assert generate_etag_from_values(v1) == generate_etag_from_values(v2)

    def test_different_values_different_etags(self):
        v1 = {"a": 1}
        v2 = {"a": 2}
        assert generate_etag_from_values(v1) != generate_etag_from_values(v2)


# ---------------------------------------------------------------------------
# check_304_from_values
# ---------------------------------------------------------------------------

class TestCheck304FromValues:
    def test_match_returns_304(self):
        request = mock.MagicMock()
        values = {"total_users": 10, "active_requests": 5}
        etag = generate_etag_from_values(values)
        request.headers = {"if-none-match": etag}
        result = check_304_from_values(request, values)
        assert result is not None
        assert result.status_code == 304

    def test_mismatch_returns_none(self):
        request = mock.MagicMock()
        values = {"total_users": 10}
        request.headers = {"if-none-match": '"wrong"'}
        assert check_304_from_values(request, values) is None


# ---------------------------------------------------------------------------
# tag_response_from_values
# ---------------------------------------------------------------------------

class TestTagResponseFromValues:
    def test_sets_etag(self):
        response = mock.MagicMock()
        response.headers = {}
        tag_response_from_values(response, {"total_users": 10})
        assert "ETag" in response.headers


# ---------------------------------------------------------------------------
# Integration tests (via TestClient)
# ---------------------------------------------------------------------------


class TestIntegration:
    """End-to-end HTTP cache behaviour using TestClient."""

    _counter = 0

    def _phone(self):
        TestIntegration._counter += 1
        return f"0900000{TestIntegration._counter:03d}"

    def test_first_request_returns_200_with_cache_headers(self, client, register_helpers, db_session):
        _create, _login = register_helpers
        pat = _create("patient", self._phone())
        headers = _login(pat.phone)
        from app.models.medication_request import MedicationRequest
        from app.models.user import User
        user = db_session.query(User).filter_by(phone=pat.phone).first()
        req = MedicationRequest(
            patient_id=user.id,
            image_path="/tmp/test.png",
            description="test",
            status="active",
            expires_at=datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc),
        )
        db_session.add(req)
        db_session.commit()
        resp = client.get("/requests/me", headers=headers)
        assert resp.status_code == 200
        assert "etag" in resp.headers
        assert "last-modified" in resp.headers

    def test_second_request_with_etag_returns_304(self, client, register_helpers):
        _create, _login = register_helpers
        pat = _create("patient", self._phone())
        headers = _login(pat.phone)
        resp1 = client.get("/requests/me", headers=headers)
        etag = resp1.headers["etag"]
        resp2 = client.get(
            "/requests/me",
            headers={**headers, "If-None-Match": etag},
        )
        assert resp2.status_code == 304
        assert resp2.text == ""

    def test_after_data_change_etag_differs(self, client, register_helpers, db_session):
        _create, _login = register_helpers
        pat = _create("patient", self._phone())
        headers = _login(pat.phone)

        resp1 = client.get("/requests/me", headers=headers)
        etag_before = resp1.headers["etag"]

        from app.models.medication_request import MedicationRequest
        from app.models.user import User
        from datetime import datetime, timezone, timedelta
        user = db_session.query(User).filter_by(phone=pat.phone).first()
        req = MedicationRequest(
            patient_id=user.id,
            image_path="test.jpg",
            description="test",
            status="active",
            expires_at=datetime.now(timezone.utc) + timedelta(hours=24),
            extension_count=0,
        )
        db_session.add(req)
        db_session.commit()

        resp2 = client.get(
            "/requests/me",
            headers={**headers, "If-None-Match": etag_before},
        )
        assert resp2.status_code == 200
        assert resp2.headers["etag"] != etag_before

    def test_if_modified_since_returns_304(self, client, register_helpers, db_session):
        _create, _login = register_helpers
        pat = _create("patient", self._phone())
        headers = _login(pat.phone)
        from app.models.medication_request import MedicationRequest
        from app.models.user import User
        user = db_session.query(User).filter_by(phone=pat.phone).first()
        req = MedicationRequest(
            patient_id=user.id,
            image_path="/tmp/test.png",
            description="test",
            status="active",
            expires_at=datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc),
        )
        db_session.add(req)
        db_session.commit()

        resp1 = client.get("/requests/me", headers=headers)
        last_modified = resp1.headers["last-modified"]

        resp2 = client.get(
            "/requests/me",
            headers={**headers, "If-Modified-Since": last_modified},
        )
        assert resp2.status_code == 304

    def test_if_modified_since_past_returns_200(self, client, register_helpers, db_session):
        _create, _login = register_helpers
        pat = _create("patient", self._phone())
        headers = _login(pat.phone)
        from app.models.medication_request import MedicationRequest
        from app.models.user import User
        user = db_session.query(User).filter_by(phone=pat.phone).first()
        req = MedicationRequest(
            patient_id=user.id,
            image_path="/tmp/test.png",
            description="test",
            status="active",
            expires_at=datetime(2026, 12, 31, 23, 59, 59, tzinfo=timezone.utc),
        )
        db_session.add(req)
        db_session.commit()

        resp = client.get(
            "/requests/me",
            headers={**headers, "If-Modified-Since": "Sun, 01 Jan 2020 00:00:00 GMT"},
        )
        assert resp.status_code == 200
        assert "etag" in resp.headers
        assert "last-modified" in resp.headers

    def test_malformed_if_none_match_returns_200(self, client, register_helpers):
        _create, _login = register_helpers
        pat = _create("patient", self._phone())
        headers = _login(pat.phone)

        resp = client.get(
            "/requests/me",
            headers={**headers, "If-None-Match": "invalid"},
        )
        assert resp.status_code == 200

    def test_admin_dashboard_etag_changes(self, client, register_helpers, db_session):
        _create, _login = register_helpers
        adm = _create("admin", self._phone())
        headers = _login(adm.phone)

        resp1 = client.get("/admin/dashboard", headers=headers)
        assert resp1.status_code == 200
        assert "etag" in resp1.headers
        etag1 = resp1.headers["etag"]

        from app.core.security import hash_password
        from app.models.user import User
        u = User(
            name="New Patient",
            phone="0990000001",
            password_hash=hash_password("SuperSecret1"),
            role="patient",
            status="active",
            token_version=0,
        )
        db_session.add(u)
        db_session.commit()

        resp2 = client.get(
            "/admin/dashboard",
            headers={**headers, "If-None-Match": etag1},
        )
        assert resp2.status_code == 200
        assert resp2.headers["etag"] != etag1
