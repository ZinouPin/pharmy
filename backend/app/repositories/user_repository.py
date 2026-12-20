from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.user import User
from app.repositories._uuidutil import to_uuid


class UserRepository:
    """Database access layer for the User model. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``. The owning
    SERVICE is responsible for ``commit()``/``rollback()`` so a single business
    operation maps to exactly one transaction (see Phase 8).
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_phone(self, phone: str) -> User | None:
        return (
            self.db.query(User)
            .filter(User.phone == phone)
            .first()
        )

    def get_by_id(self, user_id) -> User | None:
        uid = to_uuid(user_id)
        if uid is None:
            return None
        return (
            self.db.query(User)
            .filter(User.id == uid)
            .first()
        )

    def get_many_by_id(self, user_ids) -> list[User]:
        """Load many users by id in ONE query (avoids an N+1 over a row list).

        Invalid ids (non-UUID strings) are silently dropped. The returned list
        is unordered; callers should index by ``str(user.id)``. Empty/empty-
        after-dedup input returns [] without hitting the DB.
        """
        uids = []
        seen = set()
        for raw in user_ids:
            uid = to_uuid(raw)
            if uid is None or uid in seen:
                continue
            seen.add(uid)
            uids.append(uid)
        if not uids:
            return []
        return self.db.query(User).filter(User.id.in_(uids)).all()

    def create(self, user: User) -> User:
        self.db.add(user)
        self.db.flush()
        return user

    def update(self, user: User) -> User:
        """Persist changes on a tracked User object (flush only)."""
        self.db.flush()
        return user

    def list_users(
        self,
        role: str | None = None,
        status: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[User]:
        """List users filtered by optional role and status, newest first."""
        query = self.db.query(User)
        if role is not None:
            query = query.filter(User.role == role)
        if status is not None:
            query = query.filter(User.status == status)
        return (
            query.order_by(User.created_at.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )

    def update_status(self, user: User, status: str) -> User:
        """Update user status (flush only; caller commits)."""
        user.status = status
        self.db.flush()
        return user

    def increment_token_version(self, user: User) -> User:
        """Bump token_version, invalidating all previously issued JWTs (flush only).

        Objective 6 — outstanding tokens embed the old token_version and are
        rejected by get_current_user after the next commit.

        Atomic UPDATE (read-modify-write in Python would lose an increment
        under two concurrent logout-all calls). The DB-level monotonic trigger
        (migration c5d6e7f8a9b0) only guards against *decreases*, so the
        increment itself must be atomic to avoid a lost update. The in-memory
        object is refreshed from the new value so callers see the bumped
        version without a second SELECT.
        """
        from sqlalchemy import update as sa_update

        stmt = (
            sa_update(User)
            .where(User.id == user.id)
            .values(token_version=(User.token_version or 0) + 1)
            .returning(User.token_version)
        )
        result = self.db.execute(stmt)
        new_version = result.scalar_one_or_none()
        if new_version is not None:
            user.token_version = new_version
        else:
            # Fallback for backends without RETURNING (none currently in use):
            # apply the bump in Python so the caller still sees a forward value.
            user.token_version = (user.token_version or 0) + 1
        self.db.flush()
        return user

    def set_lockout(self, user: User, locked_until) -> User:
        """Set/clear the account lockout timestamp (flush only; caller commits).

        Pass a future datetime to lock, or None to clear.
        """
        user.locked_until = locked_until
        self.db.flush()
        return user

    def atomic_transition_pharmacist_status(
        self, user_id, from_status: str, to_status: str
    ) -> bool:
        """Atomically transition a pharmacist's status.

        Uses ``UPDATE … WHERE role='pharmacist' AND status=from_status`` so
        the database is the source of truth — no TOCTOU race possible.

        Returns True if exactly one row was updated, False otherwise
        (wrong role, wrong status, or user does not exist).
        """
        uid = to_uuid(user_id)
        if uid is None:
            return False
        from sqlalchemy import update as sa_update
        stmt = (
            sa_update(User)
            .where(User.id == uid)
            .where(User.role == "pharmacist")
            .where(User.status == from_status)
            .values(status=to_status)
        )
        result = self.db.execute(stmt)
        self.db.flush()
        return result.rowcount > 0

    # --- aggregate counts (admin dashboard) ---

    def count_total(self) -> int:
        return self.db.query(func.count(User.id)).scalar() or 0

    def count_by_role(self, role: str) -> int:
        return (
            self.db.query(func.count(User.id))
            .filter(User.role == role)
            .scalar()
            or 0
        )

    def count_pharmacists_by_status(self, status_value: str) -> int:
        return (
            self.db.query(func.count(User.id))
            .filter(User.role == "pharmacist", User.status == status_value)
            .scalar()
            or 0
        )

    # --- admin operations dashboard (F10) ---

    def count_active_pharmacists(self, now=None) -> int:
        """Approved pharmacists that are not currently locked out.

        Drives the "Active Pharmacists" health card. Excludes
        suspended/rejected/pending pharmacists AND anyone whose
        ``locked_until`` is still in the future. ``now`` is overridable
        for tests.
        """
        from datetime import datetime, timezone

        if now is None:
            now = datetime.now(timezone.utc)
        return (
            self.db.query(func.count(User.id))
            .filter(
                User.role == "pharmacist",
                User.status == "approved",
                (User.locked_until.is_(None)) | (User.locked_until <= now),
            )
            .scalar()
            or 0
        )

    def count_active_users(self) -> int:
        """Active patient + approved-pharmacist accounts.

        A "best effort" view of currently usable accounts (admins
        bypass the maintenance gate so they're not counted here).
        Patient accounts with ``status='suspended'`` are excluded.
        """
        return (
            self.db.query(func.count(User.id))
            .filter(
                (
                    (User.role == "patient") & (User.status == "active")
                )
                | (
                    (User.role == "pharmacist") & (User.status == "approved")
                )
            )
            .scalar()
            or 0
        )
