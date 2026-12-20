"""Open Services schedule API tests (weekly hours + exceptions).

Weekly schedules apply ONLY to admin-curated entries
(dentist/doctor/clinic). Pharmacies stay on app-presence + manual
flag — asserted here by the unchanged pharmacy wire shape.

Time is deterministic: ``algiers_now`` in the service module is
monkeypatched to a fixed Monday (2026-09-21) morning. The engine
itself is covered without patching in test_open_service_schedule.py.
"""
from datetime import date, datetime, time
from zoneinfo import ZoneInfo

import app.services.open_services_service as svc_mod
from test_open_services import _admin, _entry_payload, _helpers

ALGIERS = ZoneInfo("Africa/Algiers")


def _fixed_monday(monkeypatch, hour=10, minute=0):
    """Pin service-layer Algiers now to Monday 2026-09-21 (deterministic
    evaluation without time freezing)."""
    now = datetime(2026, 9, 21, hour, minute, tzinfo=ALGIERS)
    monkeypatch.setattr(svc_mod, "algiers_now", lambda *a, **k: now)
    return now


def _create_open_entry(client, headers, **over):
    r = client.post(
        "/admin/open-services/entries",
        json=_entry_payload(**over),
        headers=headers,
    )
    assert r.status_code == 201, r.text
    return r.json()


def _put_schedule(client, headers, eid, periods):
    return client.put(
        f"/admin/open-services/entries/{eid}/schedule",
        json={"periods": periods},
        headers=headers,
    )


def _mon(periods_today):
    """Period dicts for Monday (weekday 0)."""
    return [
        {"weekday": 0, "opens": o, "closes": c} for o, c in periods_today
    ]


# -----------------------------------------------------------------------
# admin schedule CRUD
# -----------------------------------------------------------------------

def test_admin_schedule_put_get_roundtrip(client, db_session):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]

    r = _put_schedule(
        client, ha, eid, _mon([("08:00", "12:00"), ("14:00", "18:00")])
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["periods"] == [
        {"weekday": 0, "opens": "08:00", "closes": "12:00"},
        {"weekday": 0, "opens": "14:00", "closes": "18:00"},
    ]
    assert body["exceptions"] == []

    r = client.get(
        f"/admin/open-services/entries/{eid}/schedule", headers=ha
    )
    assert r.status_code == 200, r.text
    assert r.json() == body


def test_admin_schedule_put_replaces_whole_week(client, db_session):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]

    assert _put_schedule(client, ha, eid, _mon([("08:00", "18:00")])).status_code == 200
    r = _put_schedule(client, ha, eid, [])
    assert r.status_code == 200, r.text
    assert r.json()["periods"] == []


def test_admin_schedule_rejects_overlaps_zero_length_and_shape(
    client, db_session
):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]

    # Overlap.
    r = _put_schedule(
        client, ha, eid, _mon([("08:00", "12:00"), ("11:00", "14:00")])
    )
    assert r.status_code == 422, r.text
    # Zero-length.
    r = _put_schedule(client, ha, eid, _mon([("08:00", "08:00")]))
    assert r.status_code == 422, r.text
    # Bad shape (weekday + time format caught by Pydantic).
    r = _put_schedule(client, ha, eid, [{"weekday": 7, "opens": "08:00", "closes": "12:00"}])
    assert r.status_code == 422, r.text
    r = _put_schedule(client, ha, eid, _mon([("8:00", "12:00")]))
    assert r.status_code == 422, r.text
    r = _put_schedule(client, ha, eid, _mon([("08:00", "24:00")]))
    assert r.status_code == 422, r.text
    # Nothing was persisted by the failed writes.
    r = client.get(f"/admin/open-services/entries/{eid}/schedule", headers=ha)
    assert r.json()["periods"] == []


def test_admin_schedule_unknown_entry_404(client, db_session):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    r = _put_schedule(client, ha, "00000000-0000-0000-0000-000000000000", [])
    assert r.status_code == 404, r.text
    r = client.get(
        "/admin/open-services/entries/00000000-0000-0000-0000-000000000000/schedule",
        headers=ha,
    )
    assert r.status_code == 404, r.text


# -----------------------------------------------------------------------
# exceptions (holidays / temporary closure)
# -----------------------------------------------------------------------

def test_exception_lifecycle_and_patient_effect(client, db_session, monkeypatch):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]
    assert _put_schedule(client, ha, eid, _mon([("08:00", "18:00")])).status_code == 200
    _fixed_monday(monkeypatch, 10, 0)
    pp = login(create("patient"))

    # Open before the exception.
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert rows[0]["is_currently_open"] is True

    # Temporary closure for today.
    r = client.post(
        f"/admin/open-services/entries/{eid}/exceptions",
        json={"date": "2026-09-21", "reason": "closure"},
        headers=ha,
    )
    assert r.status_code == 201, r.text
    exc = r.json()
    assert exc["reason"] == "closure"

    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert rows[0]["is_currently_open"] is False
    assert rows[0]["closure_reason"] == "closure"

    # Duplicate date → 409.
    r = client.post(
        f"/admin/open-services/entries/{eid}/exceptions",
        json={"date": "2026-09-21", "reason": "holiday"},
        headers=ha,
    )
    assert r.status_code == 409, r.text

    # Past date → 422.
    r = client.post(
        f"/admin/open-services/entries/{eid}/exceptions",
        json={"date": "2026-09-20", "reason": "holiday"},
        headers=ha,
    )
    assert r.status_code == 422, r.text

    # Bad reason → 422 (schema Literal).
    r = client.post(
        f"/admin/open-services/entries/{eid}/exceptions",
        json={"date": "2026-12-25", "reason": "vacation"},
        headers=ha,
    )
    assert r.status_code == 422, r.text

    # Remove → schedule resumes.
    r = client.delete(
        f"/admin/open-services/entries/{eid}/exceptions/{exc['id']}",
        headers=ha,
    )
    assert r.status_code == 200, r.text
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert rows[0]["is_currently_open"] is True
    assert rows[0]["closure_reason"] is None


def test_exception_delete_scoped_to_entry(client, db_session):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid1 = _create_open_entry(client, ha)["id"]
    eid2 = _create_open_entry(client, ha, name="Dr. Other")["id"]
    r = client.post(
        f"/admin/open-services/entries/{eid1}/exceptions",
        json={"date": "2026-12-25", "reason": "holiday"},
        headers=ha,
    )
    exc_id = r.json()["id"]
    # Another entry's id never deletes (404, no reveal).
    r = client.delete(
        f"/admin/open-services/entries/{eid2}/exceptions/{exc_id}",
        headers=ha,
    )
    assert r.status_code == 404, r.text
    # Unknown id → 404.
    r = client.delete(
        f"/admin/open-services/entries/{eid1}/exceptions/00000000-0000-0000-0000-000000000000",
        headers=ha,
    )
    assert r.status_code == 404, r.text


# -----------------------------------------------------------------------
# patient list schedule state
# -----------------------------------------------------------------------

def test_patient_list_carries_schedule_state(client, db_session, monkeypatch):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    _fixed_monday(monkeypatch, 10, 0)

    eid_open = _create_open_entry(client, ha)["id"]
    _put_schedule(client, ha, eid_open, _mon([("08:00", "18:00")]))
    eid_soon = _create_open_entry(client, ha, name="Dr. Soon")["id"]
    _put_schedule(client, ha, eid_soon, _mon([("08:00", "10:30")]))
    eid_empty = _create_open_entry(client, ha, name="Dr. Empty")["id"]

    pp = login(create("patient"))
    rows = client.get("/open-services/entries", headers=pp).json()
    by_name = {r["name"]: r for r in rows}

    open_row = by_name["Dr. Benali"]
    assert open_row["is_currently_open"] is True
    assert open_row["closes_at"] == "18:00"
    assert open_row["closes_soon"] is False
    assert open_row["closure_reason"] is None
    assert "gps_latitude" not in open_row and "gps_longitude" not in open_row

    soon_row = by_name["Dr. Soon"]
    assert soon_row["is_currently_open"] is True
    assert soon_row["closes_at"] == "10:30"
    assert soon_row["closes_soon"] is True  # 30 min left ≤ 60

    # Empty week: activated but never opens — CLOSED with no next
    # opening (the engine never invents times).
    empty_row = by_name["Dr. Empty"]
    assert empty_row["is_currently_open"] is False
    assert empty_row["closes_at"] is None
    assert empty_row["closes_soon"] is False
    assert empty_row["next_opening_time"] is None
    assert empty_row["next_opening_weekday"] is None


def test_patient_list_closed_row_shows_next_opening(client, db_session, monkeypatch):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    _fixed_monday(monkeypatch, 19, 0)  # after hours
    eid = _create_open_entry(client, ha)["id"]
    _put_schedule(
        client, ha, eid,
        [{"weekday": 0, "opens": "08:00", "closes": "12:00"},
         {"weekday": 2, "opens": "09:00", "closes": "13:00"}],
    )
    pp = login(create("patient"))
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert len(rows) == 1  # activated-but-closed still surfaces
    row = rows[0]
    assert row["is_currently_open"] is False
    assert row["next_opening_time"] == "09:00"
    assert row["next_opening_weekday"] == 2
    assert row["next_opening_today"] is False
    assert row["next_opening_tomorrow"] is False


def test_patient_schedule_detail_endpoint(client, db_session):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]
    _put_schedule(client, ha, eid, _mon([("08:00", "12:00")]))
    pp = login(create("patient"))

    r = client.get(f"/open-services/entries/{eid}/schedule", headers=pp)
    assert r.status_code == 200, r.text
    assert r.json() == {
        "periods": [{"weekday": 0, "opens": "08:00", "closes": "12:00"}]
    }

    # Deactivated rows 404 (never linked from the list).
    client.patch(
        f"/admin/open-services/entries/{eid}", json={"is_open": False}, headers=ha
    )
    r = client.get(f"/open-services/entries/{eid}/schedule", headers=pp)
    assert r.status_code == 404, r.text
    r = client.get(
        "/open-services/entries/00000000-0000-0000-0000-000000000000/schedule",
        headers=pp,
    )
    assert r.status_code == 404, r.text


# -----------------------------------------------------------------------
# authorization
# -----------------------------------------------------------------------

def test_schedule_endpoints_require_admin(client, db_session):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]
    pp = login(create("patient"))

    assert client.get(
        f"/admin/open-services/entries/{eid}/schedule", headers=pp
    ).status_code == 403
    assert _put_schedule(client, pp, eid, []).status_code == 403
    assert client.post(
        f"/admin/open-services/entries/{eid}/exceptions",
        json={"date": "2026-12-25", "reason": "holiday"},
        headers=pp,
    ).status_code == 403
    assert client.delete(
        f"/admin/open-services/entries/{eid}/exceptions/00000000-0000-0000-0000-000000000000",
        headers=pp,
    ).status_code == 403
    # Anonymous → 401.
    assert client.get(
        f"/admin/open-services/entries/{eid}/schedule"
    ).status_code == 401
    assert client.get(
        f"/open-services/entries/{eid}/schedule"
    ).status_code == 401


# -----------------------------------------------------------------------
# pharmacies untouched + cascade + audit
# -----------------------------------------------------------------------

def test_pharmacy_wire_has_no_schedule_fields(client, db_session):
    """Pharmacies stay on presence + manual flag: the wire shape is
    byte-identical (no schedule keys leak onto pharmacy cards)."""
    from test_open_services import _beat, _profile

    create, login = _helpers(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm, wilaya="16", is_open=True)
    hp = login(pharm)
    _beat(client, hp)
    pp = login(create("patient"))
    rows = client.get("/open-services/pharmacies?wilaya=16", headers=pp).json()
    assert len(rows) == 1
    assert set(rows[0].keys()) == {
        "pharmacy_name",
        "phone",
        "pharmacy_address",
        "distance_km",
        "directions_url",
    }


def test_schedule_rows_cascade_with_entry(db_session):
    """Hard-deleting an entry wipes its periods + exceptions (CASCADE)."""
    import uuid

    from app.models.open_service_entry import OpenServiceEntry
    from app.models.open_service_schedule import (
        OpenServiceScheduleException,
        OpenServiceWeeklyPeriod,
    )

    entry = OpenServiceEntry(
        kind="dentist",
        name="Dr. Cascade",
        phone="+213660000000",
        address="1 Rue Test, Alger",
        wilaya_code="16",
        is_open=True,
        is_active=True,
    )
    db_session.add(entry)
    db_session.flush()
    db_session.add(
        OpenServiceWeeklyPeriod(
            entry_id=entry.id,
            weekday=0,
            opens=time(8, 0),
            closes=time(12, 0),
        )
    )
    db_session.add(
        OpenServiceScheduleException(
            entry_id=entry.id, date=date(2026, 12, 25), reason="holiday"
        )
    )
    db_session.commit()
    eid = entry.id

    db_session.delete(entry)
    db_session.commit()
    assert (
        db_session.query(OpenServiceWeeklyPeriod)
        .filter_by(entry_id=eid)
        .count()
        == 0
    )
    assert (
        db_session.query(OpenServiceScheduleException)
        .filter_by(entry_id=eid)
        .count()
        == 0
    )
    assert uuid.UUID(str(eid))  # sanity: id shape survived


def test_schedule_mutations_write_audit_rows(client, db_session):
    from app.models.audit_log import AuditLog

    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    eid = _create_open_entry(client, ha)["id"]
    _put_schedule(client, ha, eid, _mon([("08:00", "12:00")]))
    r = client.post(
        f"/admin/open-services/entries/{eid}/exceptions",
        json={"date": "2026-12-25", "reason": "holiday"},
        headers=ha,
    )
    exc_id = r.json()["id"]
    client.delete(
        f"/admin/open-services/entries/{eid}/exceptions/{exc_id}", headers=ha
    )
    actions = {
        a.action
        for a in db_session.query(AuditLog)
        .filter(AuditLog.entity_type == "open_service_entry")
        .all()
    }
    assert "open_service_schedule_updated" in actions
    assert "open_service_schedule_exception_added" in actions
    assert "open_service_schedule_exception_removed" in actions
