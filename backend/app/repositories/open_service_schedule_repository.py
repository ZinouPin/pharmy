import uuid
from datetime import date

from sqlalchemy.orm import Session

from app.models.open_service_schedule import (
    OpenServiceScheduleException,
    OpenServiceWeeklyPeriod,
)


class OpenServiceScheduleRepository:
    """Database access layer for weekly periods + schedule exceptions.

    Transaction-neutral: writes only ``add()``/``flush()``/delete+flush.
    The owning service commits. Batch getters use ``IN_`` so the patient
    list stays at a constant query count regardless of page size.
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    # ------------------------------------------------------------ periods

    def periods_for_entries(
        self, entry_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, list[OpenServiceWeeklyPeriod]]:
        if not entry_ids:
            return {}
        rows = (
            self.db.query(OpenServiceWeeklyPeriod)
            .filter(OpenServiceWeeklyPeriod.entry_id.in_(entry_ids))
            .order_by(
                OpenServiceWeeklyPeriod.weekday.asc(),
                OpenServiceWeeklyPeriod.opens.asc(),
            )
            .all()
        )
        out: dict[uuid.UUID, list[OpenServiceWeeklyPeriod]] = {
            eid: [] for eid in entry_ids
        }
        for row in rows:
            out.setdefault(row.entry_id, []).append(row)
        return out

    def replace_periods(
        self,
        entry_id: uuid.UUID,
        rows: list[OpenServiceWeeklyPeriod],
    ) -> list[OpenServiceWeeklyPeriod]:
        """Full replace: delete the entry's existing week, insert the new
        one. Callers validate BEFORE calling (all-or-nothing)."""
        self.db.query(OpenServiceWeeklyPeriod).filter(
            OpenServiceWeeklyPeriod.entry_id == entry_id
        ).delete(synchronize_session=False)
        for row in rows:
            self.db.add(row)
        self.db.flush()
        return rows

    # ---------------------------------------------------------- exceptions

    def exceptions_for_entries(
        self, entry_ids: list[uuid.UUID], *, since: date
    ) -> dict[uuid.UUID, dict[date, str]]:
        """Upcoming exceptions per entry: {entry_id: {date: reason}}."""
        if not entry_ids:
            return {}
        rows = (
            self.db.query(OpenServiceScheduleException)
            .filter(
                OpenServiceScheduleException.entry_id.in_(entry_ids),
                OpenServiceScheduleException.date >= since,
            )
            .order_by(OpenServiceScheduleException.date.asc())
            .all()
        )
        out: dict[uuid.UUID, dict[date, str]] = {
            eid: {} for eid in entry_ids
        }
        for row in rows:
            out.setdefault(row.entry_id, {})[row.date] = row.reason
        return out

    def exceptions_for_entry(
        self, entry_id: uuid.UUID
    ) -> list[OpenServiceScheduleException]:
        return (
            self.db.query(OpenServiceScheduleException)
            .filter(OpenServiceScheduleException.entry_id == entry_id)
            .order_by(OpenServiceScheduleException.date.asc())
            .all()
        )

    def add_exception(
        self, exc: OpenServiceScheduleException
    ) -> OpenServiceScheduleException:
        self.db.add(exc)
        self.db.flush()
        return exc

    def get_exception(
        self, exception_id: uuid.UUID
    ) -> OpenServiceScheduleException | None:
        return (
            self.db.query(OpenServiceScheduleException)
            .filter(OpenServiceScheduleException.id == exception_id)
            .first()
        )

    def delete_exception(
        self, exc: OpenServiceScheduleException
    ) -> OpenServiceScheduleException:
        self.db.delete(exc)
        self.db.flush()
        return exc
