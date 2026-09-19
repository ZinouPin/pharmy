"""create weekly schedule + exception tables for Open Services entries

Revision ID: f7a8b9c0d1e2
Revises: f6a7b8c9d0e1
Create Date: 2026-09-19 00:00:00.000000

Operating schedules for admin-curated directory entries
(dentist/doctor/clinic ONLY — pharmacies never use these tables;
pharmacy OPEN stays app-presence + pharmacist manual flag).

* ``open_service_weekly_periods`` — one row per opening interval:
  (entry_id, weekday 0=Mon…6=Sun, opens TIME, closes TIME).
  Multiple rows per weekday = split hours. Overnight =
  closes <= opens (spills past midnight). Times are naive
  wall-clock Africa/Algiers (see ``app/models/open_service_schedule.py``).
* ``open_service_schedule_exceptions`` — one row per closed date:
  (entry_id, date, reason 'holiday'|'closure'), unique per
  (entry, date). Row presence = closed all day; weekly rows are
  never modified, so temporary closures expire by date.

New tables only — no existing data touched. Both FKs are
ON DELETE CASCADE (entry deletion wipes its schedule).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f7a8b9c0d1e2"
down_revision: str | None = "f6a7b8c9d0e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "open_service_weekly_periods",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "entry_id",
            sa.Uuid(),
            sa.ForeignKey("open_service_entries.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("weekday", sa.SmallInteger(), nullable=False),
        sa.Column("opens", sa.Time(), nullable=False),
        sa.Column("closes", sa.Time(), nullable=False),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_weekly_periods_entry_weekday",
        "open_service_weekly_periods",
        ["entry_id", "weekday"],
    )
    op.create_table(
        "open_service_schedule_exceptions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column(
            "entry_id",
            sa.Uuid(),
            sa.ForeignKey("open_service_entries.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("reason", sa.String(length=16), nullable=False),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint(
            "entry_id", "date", name="uq_schedule_exception_entry_date"
        ),
    )
    op.create_index(
        "ix_schedule_exceptions_entry_date",
        "open_service_schedule_exceptions",
        ["entry_id", "date"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_schedule_exceptions_entry_date",
        table_name="open_service_schedule_exceptions",
    )
    op.drop_table("open_service_schedule_exceptions")
    op.drop_index(
        "ix_weekly_periods_entry_weekday",
        table_name="open_service_weekly_periods",
    )
    op.drop_table("open_service_weekly_periods")
