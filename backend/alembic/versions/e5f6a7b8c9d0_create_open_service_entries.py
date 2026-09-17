"""create open_service_entries table for admin-curated directory

Revision ID: e5f6a7b8c9d0
Revises: d4e5f6a7b8c9
Create Date: 2026-09-18 00:00:00.000000

Open Services directory entries (dentists, doctors, clinics), fully
admin-managed. One row = one location (visible address + admin GPS).
New table only — no existing data touched.

* ``kind`` — 'dentist' | 'doctor' | 'clinic' (explicit discriminator;
  doctor vs clinic stay distinct per spec).
* ``is_open`` — admin-controlled availability flag (fail-closed FALSE).
* ``is_active`` — admin soft-disable; inactive rows never surface.
* ``gps_latitude`` / ``gps_longitude`` — admin GPS, nullable; NULL =
  "no GPS" (directions fall back to the visible address, never
  geocoding).
* Patient DTOs never expose GPS or internal metadata — enforced in
  the service/serializers, not just by omission here.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e5f6a7b8c9d0"
down_revision: str | None = "d4e5f6a7b8c9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "open_service_entries",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("phone", sa.String(length=32), nullable=False),
        sa.Column("specialty", sa.String(length=200), nullable=True),
        sa.Column("clinic_name", sa.String(length=200), nullable=True),
        sa.Column("description", sa.String(length=2000), nullable=True),
        sa.Column("address", sa.String(length=300), nullable=False),
        sa.Column("gps_latitude", sa.Float(), nullable=True),
        sa.Column("gps_longitude", sa.Float(), nullable=True),
        sa.Column("wilaya_code", sa.String(length=2), nullable=False),
        sa.Column(
            "is_open",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
        sa.Column(
            "is_active",
            sa.Boolean(),
            nullable=False,
            server_default=sa.true(),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_open_service_entries_lookup",
        "open_service_entries",
        ["kind", "wilaya_code", "is_open", "is_active"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_open_service_entries_lookup", table_name="open_service_entries"
    )
    op.drop_table("open_service_entries")
