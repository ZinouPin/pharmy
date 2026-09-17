"""add manual open flag + heartbeat timestamp to pharmacist_profiles

Revision ID: d4e5f6a7b8c9
Revises: c8d9e0f1a2b3
Create Date: 2026-09-18 00:00:00.000000

Open Services presence (pharmacy OPEN = app connected AND manual OPEN):

* ``is_open`` — pharmacist-controlled manual flag. NOT NULL DEFAULT
  FALSE (fail-closed: pre-feature rows read CLOSED until the pharmacist
  opts in via PUT /me/open-status).
* ``last_seen_at`` — UTC timestamp of the last presence heartbeat
  (POST /me/presence/heartbeat). NULL = never seen (fail-closed).
  A pharmacy counts as "application connected" only while this is
  within PRESENCE_THRESHOLD_SECONDS; staleness is evaluated lazily at
  read time, so no sweep job is needed.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d4e5f6a7b8c9"
down_revision: str | None = "c8d9e0f1a2b3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "pharmacist_profiles",
        sa.Column(
            "is_open",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )
    op.add_column(
        "pharmacist_profiles",
        sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("pharmacist_profiles", "last_seen_at")
    op.drop_column("pharmacist_profiles", "is_open")
