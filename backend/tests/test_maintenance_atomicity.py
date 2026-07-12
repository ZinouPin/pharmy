"""Maintenance-mode atomicity tests (Phase 14 O2).

Proves the C2 fix: maintenance state and its audit row commit atomically. If
the audit write fails, the maintenance flag must NOT be set (no inconsistent
state). Also covers durability: the state survives a "process restart" (a new
MaintenanceService instance with a fresh in-memory cache) because it now lives
in the DB.
"""
import uuid


def test_enable_maintenance_atomic_with_audit(client, db_session):
    """If the audit insert fails, maintenance must NOT be enabled."""
    from app.services.maintenance_service import MaintenanceService
    from app.services.audit_log_service import AuditLogService

    svc = MaintenanceService(db_session)
    # Force the audit write to fail by monkeypatching log_action to raise.
    orig = AuditLogService.log_action
    AuditLogService.log_action = lambda *a, **kw: (_ for _ in ()).throw(
        RuntimeError("simulated audit failure")
    )
    try:
        try:
            svc.enable_maintenance(actor_id=uuid.uuid4())
        except RuntimeError:
            pass  # the fix may propagate; either way the flag must be False
        # The invariant: if audit failed, maintenance is NOT enabled.
        assert svc.is_enabled() is False, (
            "maintenance enabled without an audit row — C2 bug present"
        )
    finally:
        AuditLogService.log_action = orig


def test_maintenance_state_persists_in_db(client, db_session):
    """The DB is the source of truth: a new service instance reads the same
    state. (Phase 14 O2: DB-backed setting, not in-memory-only.)"""
    from app.services.maintenance_service import MaintenanceService

    svc1 = MaintenanceService(db_session)
    svc1.enable_maintenance(actor_id=uuid.uuid4())
    db_session.commit()

    # A brand-new service instance (simulating a process restart) must observe
    # the DB-backed state, NOT a fresh in-memory default.
    svc2 = MaintenanceService(db_session)
    assert svc2.is_enabled() is True, "state lost across instances — not DB-backed"

    svc2.disable_maintenance(actor_id=uuid.uuid4())
    db_session.commit()
    assert MaintenanceService(db_session).is_enabled() is False
