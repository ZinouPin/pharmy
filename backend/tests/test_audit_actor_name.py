"""Audit actor names: GET /admin/audit-logs resolves actor_user_id to
the current user name in ONE batched query (never N+1).

Deleted actors (SET NULL) and system actions (actor None) yield
actor_name None — the client falls back to the UUID / "not available".
"""
from test_admin import _helpers, _latest_phone


def _logs(client, headers):
    r = client.get("/admin/audit-logs?limit=100", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def test_actor_name_resolved_for_known_user(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    patient = create("patient", "auto-")
    hp = login(patient.phone)
    # Generate a patient-actor row (patient creates a request → audit).
    # Simpler: any authenticated action with an audit row works — login
    # itself writes one (login_success with actor=user.id).
    _ = hp
    rows = _logs(client, ha)
    mine = [r for r in rows if r["actor_user_id"] == str(patient.id)]
    assert mine, "expected an audit row for the patient actor"
    assert mine[0]["actor_name"] == patient.name


def test_actor_name_none_for_deleted_actor(client, db_session):
    from app.models.audit_log import AuditLog

    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    doomed = create("patient", "auto-")
    doomed_id = str(doomed.id)
    doomed_name = doomed.name
    # Audit row pointing at the soon-deleted user.
    db_session.add(
        AuditLog(
            actor_user_id=doomed.id,
            action="test_action",
            entity_type="user",
            entity_id=doomed.id,
            details="test",
        )
    )
    db_session.commit()
    # Hard-delete the user (admin soft-delete path also nulls the FK;
    # direct delete exercises the same SET NULL semantics).
    db_session.delete(doomed)
    db_session.commit()

    rows = _logs(client, ha)
    # The row survives (history preserved) but the actor is anonymised.
    doomed_rows = [r for r in rows if r["actor_user_id"] is None]
    assert doomed_rows, "expected the orphaned audit row to survive"
    assert all(r["actor_name"] is None for r in doomed_rows)
    assert doomed_name  # sanity: the name existed before deletion


def test_actor_name_none_for_system_action(client, db_session):
    from app.models.audit_log import AuditLog

    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    db_session.add(
        AuditLog(
            actor_user_id=None,
            action="requests_expired_batch",
            entity_type="medication_request",
            entity_id=None,
            details="scheduler sweep",
        )
    )
    db_session.commit()

    rows = _logs(client, ha)
    sys_rows = [r for r in rows if r["action"] == "requests_expired_batch"]
    assert sys_rows
    assert sys_rows[0]["actor_user_id"] is None
    assert sys_rows[0]["actor_name"] is None
