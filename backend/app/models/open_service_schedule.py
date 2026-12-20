"""Weekly operating schedules for Open Services directory entries.

Applies ONLY to admin-curated entries (dentist/doctor/clinic) in
``open_service_entries``. Pharmacies NEVER use this — pharmacy
effective-OPEN stays app-presence + pharmacist manual flag
(see ``presence_service``).

Two tables:

* ``OpenServiceWeeklyPeriod`` — one row = one opening interval on one
  weekday (Monday=0 … Sunday=6, matching ``datetime.weekday()``).
  Multiple rows per weekday = split hours (e.g. 08:00–12:00 +
  14:00–18:00). Overnight = ``closes <= opens`` (e.g. 20:00–02:00
  means Monday 20:00 through Tuesday 02:00); ``closes == opens`` is
  rejected as zero-length. Times are naive wall-clock in
  Africa/Algiers — the engine converts "now" into Algiers before
  comparing, so neither the DB session TZ nor the browser TZ matters.
* ``OpenServiceScheduleException`` — one row = one closed date
  (holiday or temporary closure). Presence of a row closes the entry
  for that whole date; the weekly schedule is untouched, so a
  temporary closure naturally expires when its date passes. At most
  one row per (entry, date).

Both are owned content: entry deletion cascades (same pattern as
``exchange_lines``). No schedule rows = always-CLOSED-when-activated
(fail-closed); an activated entry with an empty week still surfaces
on the patient list as CLOSED.
"""
import uuid
from datetime import date as date_cls
from datetime import time as time_cls

from sqlalchemy import (
    Date,
    ForeignKey,
    Index,
    SmallInteger,
    String,
    Time,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.database.base import Base


class OpenServiceWeeklyPeriod(Base):
    __tablename__ = "open_service_weekly_periods"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    entry_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("open_service_entries.id", ondelete="CASCADE"),
        nullable=False,
    )
    # 0=Monday … 6=Sunday (datetime.weekday() convention).
    weekday: Mapped[int] = mapped_column(SmallInteger, nullable=False)
    # Naive wall-clock Africa/Algiers times. Overnight when
    # closes <= opens (spills past midnight into the next day).
    opens: Mapped[time_cls] = mapped_column(Time, nullable=False)
    closes: Mapped[time_cls] = mapped_column(Time, nullable=False)

    __table_args__ = (
        Index(
            "ix_weekly_periods_entry_weekday",
            "entry_id",
            "weekday",
        ),
    )


class OpenServiceScheduleException(Base):
    __tablename__ = "open_service_schedule_exceptions"

    id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    entry_id: Mapped[uuid.UUID] = mapped_column(
        Uuid(as_uuid=True),
        ForeignKey("open_service_entries.id", ondelete="CASCADE"),
        nullable=False,
    )
    # The closed date (Algiers calendar day). Row presence = closed
    # all day; weekly rows are never modified.
    date: Mapped[date_cls] = mapped_column(Date, nullable=False)
    # 'holiday' | 'closure' (temporary closure). Display-only; both
    # behave identically in evaluation.
    reason: Mapped[str] = mapped_column(String(16), nullable=False)

    __table_args__ = (
        UniqueConstraint(
            "entry_id",
            "date",
            name="uq_schedule_exception_entry_date",
        ),
        Index(
            "ix_schedule_exceptions_entry_date",
            "entry_id",
            "date",
        ),
    )
