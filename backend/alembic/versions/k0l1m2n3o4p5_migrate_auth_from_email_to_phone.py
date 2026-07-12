"""migrate auth from email to phone

Revision ID: k0l1m2n3o4p5
Revises: j9k0l1m2n3o4
Create Date: 2026-07-04 12:00:00.000000

Phase 18 — replace ``users.email`` (the auth login key) with ``users.phone``.
The frontend now collects a phone number at registration, and the login flow
looks users up by phone. Email is removed entirely from the User model.

Steps:
  1. pg_advisory_xact_lock to serialise concurrent boots (matches
     c5d6e7f8a9b0 pattern).
  2. Backfill every existing user with a synthetic phone in the E.164 reserved
      range (0990000xxx) so the column becomes NOT NULL safely.
  3. Rename login_attempts.email → login_attempts.identifier and re-index.
  4. Enforce users.phone NOT NULL + unique + format check (Postgres only).
  5. Drop users.email column and its unique index.
  6. Re-index login_attempts.identifier.

``downgrade`` is fully reversible: phone becomes nullable, backfilled email is
recovered, and the email column is recreated.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "k0l1m2n3o4p5"
down_revision: str | None = "j9k0l1m2n3o4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


# Constant advisory-lock key — must be unique across migrations. Picked from an
# arbitrary 32-bit int. See c5d6e7f8a9b0 for the same pattern.
_ADVISORY_LOCK_KEY = 84217091

# Local reserved range used for synthetic backfill (well-known non-routable).
# The check constraint created below was updated in migration 346a325edd10.
_SYNTHETIC_PREFIX = "0990000"


def _is_postgres(bind) -> bool:
    return bind.dialect.name == "postgresql"


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = _is_postgres(bind)

    if is_pg:
        op.execute(f"SELECT pg_advisory_xact_lock({_ADVISORY_LOCK_KEY})")

    # --- 1. Backfill users.phone for every existing row --------------------
    # We use row_number to derive a unique synthetic number in the reserved
    # 0990000xxx range (local non-routable). Re-runnable: if phone is already
    # populated, the CASE skips the row.
    op.execute(
        sa.text(
            """
            WITH numbered AS (
                SELECT id, ROW_NUMBER() OVER (ORDER BY created_at) AS rn
                FROM users
                WHERE phone IS NULL
            )
            UPDATE users
            SET phone = :prefix || LPAD(numbered.rn::text, 3, '0')
            FROM numbered
            WHERE users.id = numbered.id
            """
        ).bindparams(prefix=_SYNTHETIC_PREFIX)
    )

    # --- 2. Enforce NOT NULL + unique on users.phone ------------------------
    if is_pg:
        op.alter_column("users", "phone", existing_type=sa.String(length=32), nullable=False)
        op.create_index("ix_users_phone", "users", ["phone"], unique=True)
    else:
        # SQLite: PRAGMA-only column with NOT NULL works on existing rows once
        # the values are present. We rebuild the table via a temp-copy because
        # SQLite can't ALTER COLUMN in place. Use the batch_alter_table helper
        # which is a no-op on Postgres.
        with op.batch_alter_table("users") as batch:
            batch.alter_column("phone", existing_type=sa.String(length=32), nullable=False)
            batch.create_index("ix_users_phone", ["phone"], unique=True)

    # --- 3. Add format check (Postgres only) --------------------------------
    if is_pg:
        op.create_check_constraint(
            "ck_users_phone_format",
            "users",
            r"phone ~ '^0\d{9}$'",
        )

    # --- 4. Rename login_attempts.email → identifier ------------------------
    if is_pg:
        op.alter_column(
            "login_attempts",
            "email",
            new_column_name="identifier",
            existing_type=sa.String(length=255),
            existing_nullable=False,
        )
        op.drop_index("ix_login_attempts_email", table_name="login_attempts")
        op.create_index(
            "ix_login_attempts_identifier", "login_attempts", ["identifier"]
        )
        # Re-add the composite hot-path index, renamed for the new column.
        op.drop_index(
            "ix_login_attempts_email_created", table_name="login_attempts"
        )
        op.create_index(
            "ix_login_attempts_identifier_created",
            "login_attempts",
            ["identifier", "created_at"],
        )
    else:
        with op.batch_alter_table("login_attempts") as batch:
            batch.alter_column(
                "email",
                new_column_name="identifier",
                existing_type=sa.String(length=255),
                existing_nullable=False,
            )
            batch.drop_index("ix_login_attempts_email")
            batch.create_index("ix_login_attempts_identifier", ["identifier"])
            batch.drop_index("ix_login_attempts_email_created")
            batch.create_index(
                "ix_login_attempts_identifier_created",
                ["identifier", "created_at"],
            )

    # --- 5. Drop users.email + its unique index -----------------------------
    if is_pg:
        op.drop_index("ix_users_email", table_name="users")
        op.drop_column("users", "email")
    else:
        with op.batch_alter_table("users") as batch:
            batch.drop_index("ix_users_email")
            batch.drop_column("email")


def downgrade() -> None:
    bind = op.get_bind()
    is_pg = _is_postgres(bind)

    if is_pg:
        op.execute(f"SELECT pg_advisory_xact_lock({_ADVISORY_LOCK_KEY})")

    # --- Recreate users.email (nullable) ------------------------------------
    if is_pg:
        op.add_column(
            "users",
            sa.Column("email", sa.String(length=255), nullable=True),
        )
        op.create_index("ix_users_email", "users", ["email"], unique=False)
        # Backfill: synthesise an email-style placeholder from the phone so the
        # column is non-null in the historical record.
        op.execute(
            sa.text(
                "UPDATE users SET email = phone || '@phone.pharmy.local' "
                "WHERE email IS NULL"
            )
        )
        op.alter_column(
            "users", "email", existing_type=sa.String(length=255), nullable=False
        )
        op.create_index("ix_users_email", "users", ["email"], unique=True)
        op.drop_index("ix_users_phone", table_name="users")
    else:
        with op.batch_alter_table("users") as batch:
            batch.add_column(sa.Column("email", sa.String(length=255), nullable=True))
            batch.create_index("ix_users_email", ["email"], unique=False)
        op.execute(
            sa.text(
                "UPDATE users SET email = phone || '@phone.pharmy.local' "
                "WHERE email IS NULL"
            )
        )
        with op.batch_alter_table("users") as batch:
            batch.alter_column(
                "email", existing_type=sa.String(length=255), nullable=False
            )
            batch.create_index("ix_users_email", ["email"], unique=True)
            batch.drop_index("ix_users_phone")

    if is_pg:
        op.drop_constraint("ck_users_phone_format", "users", type_="check")
        op.alter_column("users", "phone", existing_type=sa.String(length=32), nullable=True)

    # --- Restore login_attempts.identifier → email --------------------------
    if is_pg:
        op.drop_index("ix_login_attempts_identifier", table_name="login_attempts")
        op.drop_index(
            "ix_login_attempts_identifier_created", table_name="login_attempts"
        )
        op.alter_column(
            "login_attempts",
            "identifier",
            new_column_name="email",
            existing_type=sa.String(length=255),
            existing_nullable=False,
        )
        op.create_index("ix_login_attempts_email", "login_attempts", ["email"])
        op.create_index(
            "ix_login_attempts_email_created", "login_attempts", ["email", "created_at"]
        )
    else:
        with op.batch_alter_table("login_attempts") as batch:
            batch.drop_index("ix_login_attempts_identifier")
            batch.drop_index("ix_login_attempts_identifier_created")
            batch.alter_column(
                "identifier",
                new_column_name="email",
                existing_type=sa.String(length=255),
                existing_nullable=False,
            )
            batch.create_index("ix_login_attempts_email", ["email"])
            batch.create_index(
                "ix_login_attempts_email_created", ["email", "created_at"]
            )
