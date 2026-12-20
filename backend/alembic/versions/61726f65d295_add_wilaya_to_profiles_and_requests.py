"""add_wilaya_to_profiles_and_requests

Adds a ``wilaya_codes`` column to two tables so the platform can target
medication requests to specific Algerian wilayas (provinces) and let
pharmacists choose which wilayas they want to receive requests from.

* ``pharmacist_profiles.wilaya_codes`` is NULL-able; legacy pre-feature
  rows stay NULL and are treated as fail-closed (the pharmacist sees no
  requests until they re-save their profile).
* ``medication_requests.wilaya_codes`` is NOT NULL with a default of
  ``''`` (empty string). Legacy pre-feature requests stay empty and
  likewise fail-closed in the new feed.

The format is a comma-separated list of zero-padded 2-digit codes
(``"19,06"`` for Setif + Bejaia). We picked the CSV form so a single
``String(200)`` column works on both Postgres and SQLite — the matching
SQL uses ``LIKE '%,' || :code || ',%'`` to keep it dialect-portable.

Revision ID: 61726f65d295
Revises: k0l1m2n3o4p5
Create Date: 2026-07-04 20:44:36.669695

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "61726f65d295"
down_revision: Union[str, Sequence[str], None] = "k0l1m2n3o4p5"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _is_postgres(bind) -> bool:
    return bind.dialect.name == "postgresql"


def upgrade() -> None:
    bind = op.get_bind()
    is_pg = _is_postgres(bind)

    # pharmacist_profiles.wilaya_codes (NULL-able for legacy rows).
    with op.batch_alter_table("pharmacist_profiles") as batch:
        batch.add_column(sa.Column("wilaya_codes", sa.String(length=200), nullable=True))

    # medication_requests.wilaya_codes (NOT NULL, default empty for legacy).
    if is_pg:
        op.add_column(
            "medication_requests",
            sa.Column(
                "wilaya_codes",
                sa.String(length=200),
                nullable=False,
                server_default="",
            ),
        )
    else:
        # SQLite: NOT NULL + default on an existing column requires a table
        # rebuild, which the batch helper handles.
        with op.batch_alter_table("medication_requests") as batch:
            batch.add_column(
                sa.Column(
                    "wilaya_codes",
                    sa.String(length=200),
                    nullable=False,
                    server_default="",
                )
            )


def downgrade() -> None:
    bind = op.get_bind()
    is_pg = _is_postgres(bind)

    if is_pg:
        op.drop_column("medication_requests", "wilaya_codes")
    else:
        with op.batch_alter_table("medication_requests") as batch:
            batch.drop_column("wilaya_codes")

    with op.batch_alter_table("pharmacist_profiles") as batch:
        batch.drop_column("wilaya_codes")
