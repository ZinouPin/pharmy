import re
import uuid
from datetime import datetime

from sqlalchemy import DateTime, Index, Integer, String, Uuid, func
from sqlalchemy.orm import Mapped, mapped_column, validates

from app.database.base import Base


# Local format: leading '0' then exactly 9 digits (10 total).
_PHONE_PATTERN = re.compile(r"^0\d{9}$")


class User(Base):
    __tablename__ = "users"

    # P1-7 fix: declare the (role, status) composite index that exists
    # in migration f4e5d6c7b8a9 but was missing from the model
    # metadata. The test suite uses ``Base.metadata.create_all`` so the
    # test DB schema lacked this index, producing test/prod plan
    # divergence. Additive — production schema is unchanged.
    __table_args__ = (
        Index("ix_users_role_status", "role", "status"),
    )

    @validates("phone")
    def _validate_phone(self, key, value):
        if not _PHONE_PATTERN.match(value):
            raise ValueError(f"Invalid phone format: {value!r}")
        return value

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    # Auth login key. The user types a phone at registration; login is by phone.
    # Populated for every account (patient, pharmacist, admin). The phone-perk
    # feature (AGENTS.md "Phone perk") controls whether pharmacists can *see*
    # a patient's phone — this column is always populated, only its visibility
    # on pharmacy-facing surfaces is gated.
    phone: Mapped[str] = mapped_column(
        String(32), nullable=False, unique=True, index=True
    )
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    # Objective 6 — token invalidation. The JWT carries the value at issue
    # time; get_current_user rejects any token whose version is stale. Bump it
    # on suspend / logout-all / password reset to invalidate outstanding tokens.
    token_version: Mapped[int] = mapped_column(
        Integer, nullable=False, server_default="0", default=0
    )
    # Objective 2 — lockout. NULL or a past timestamp means "not locked".
    locked_until: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Default wilaya preference (patient-facing). NULL means "no preference";
    # the create-request form then falls back to its current empty behaviour.
    # Not used for any server-side targeting — the request still carries its
    # own explicit ``wilaya_codes`` list. Pharmacists are unaffected (their
    # multi-wilaya targeting lives on ``pharmacist_profiles.wilaya_codes``).
    default_wilaya_code: Mapped[str | None] = mapped_column(
        String(2), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
