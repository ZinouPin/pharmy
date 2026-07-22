from sqlalchemy.orm import Session

from app.models.pharmacist_profile import PharmacistProfile
from app.models.user import User
from app.repositories._uuidutil import to_uuid


class PharmacistProfileRepository:
    """Database access layer for PharmacistProfile. No business logic."""

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_user_id(self, user_id) -> PharmacistProfile | None:
        uid = to_uuid(user_id)
        if uid is None:
            return None
        return (
            self.db.query(PharmacistProfile)
            .filter(PharmacistProfile.user_id == uid)
            .first()
        )

    def get_many_by_user_id(self, user_ids) -> list[PharmacistProfile]:
        """Batch-load profiles by user id (admin leaderboard detail path).

        One SELECT, no N+1. Invalid ids are silently dropped; the
        result is unordered. Empty input returns ``[]`` without
        touching the DB.
        """
        uids = [uid for uid in (to_uuid(i) for i in user_ids) if uid is not None]
        if not uids:
            return []
        return (
            self.db.query(PharmacistProfile)
            .filter(PharmacistProfile.user_id.in_(uids))
            .all()
        )

    def create(self, profile: PharmacistProfile) -> PharmacistProfile:
        """Insert a profile row (flush only; caller owns the transaction)."""
        self.db.add(profile)
        self.db.flush()
        return profile

    def update(self, profile: PharmacistProfile) -> PharmacistProfile:
        """Persist changes to an existing profile row (flush only; caller
        owns the transaction).

        The ``profile`` argument is the already-mutated ORM instance; this
        method just flushes it so callers get a single, transaction-owned
        commit boundary (matching :meth:`create`).
        """
        self.db.flush()
        return profile

    def list_pending_pharmacists(
        self, limit: int = 100, offset: int = 0
    ) -> list[tuple[User, PharmacistProfile]]:
        """Pending pharmacists joined with their profile, oldest first.

        Returns (User, PharmacistProfile) tuples. Users without a profile are
        excluded (an inner join — a pharmacist without a profile is a data
        integrity issue, not a moderation candidate).
        """
        return (
            self.db.query(User, PharmacistProfile)
            .join(
                PharmacistProfile,
                PharmacistProfile.user_id == User.id,
            )
            .filter(User.role == "pharmacist", User.status == "pending")
            .order_by(User.created_at.asc())
            .limit(limit)
            .offset(offset)
            .all()
        )

    def list_approved_with_profiles(self) -> list[tuple[User, PharmacistProfile]]:
        """Approved pharmacists joined with their profile in ONE query.

        Used by the new-request notification fan-out so we don't issue a
        per-pharmacist profile lookup (an N+1 over every approved pharmacist
        on every request creation). Users without a profile are excluded
        (inner join) — a pharmacist without a profile cannot have wilaya_codes
        set, so they'd be filtered out of the fan-out anyway.
        """
        return (
            self.db.query(User, PharmacistProfile)
            .join(
                PharmacistProfile,
                PharmacistProfile.user_id == User.id,
            )
            .filter(User.role == "pharmacist", User.status == "approved")
            .all()
        )

    def list_pharmacies_with_perk_filter(
        self,
        *,
        perk: bool | None = None,
        navigation_perk: bool | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[tuple[User, PharmacistProfile]]:
        """All pharmacists joined with their profile, newest first.

        ``perk``: filter to True (phone-perk granted), False (revoked), or
        None (all). Used by /admin/pharmacies for the phone-perk column.
        ``navigation_perk``: same filter for the navigation perk. The two
        filters AND together when both are set.
        """
        query = (
            self.db.query(User, PharmacistProfile)
            .join(
                PharmacistProfile,
                PharmacistProfile.user_id == User.id,
            )
            .filter(User.role == "pharmacist")
        )
        if perk is not None:
            query = query.filter(PharmacistProfile.phone_perk_granted == perk)
        if navigation_perk is not None:
            query = query.filter(
                PharmacistProfile.navigation_perk_granted == navigation_perk
            )
        return (
            query.order_by(User.created_at.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )
