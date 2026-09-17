import re
import uuid

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models.open_service_entry import OpenServiceEntry


def _escape_like_pattern(value: str) -> str:
    r"""Escape SQL LIKE special characters (``%``, ``_``, ``\``).

    Mirrors ``medication_request_repository._escape_like_pattern``; the
    caller wraps the result in ``%...%`` and passes ``escape="\\"``.
    """
    return re.sub(r"([%_\\])", r"\\\1", value)


class OpenServiceEntryRepository:
    """Database access layer for OpenServiceEntry. No business logic.

    Transaction-neutral: writes only ``add()``/``flush()``. The owning
    service commits.
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def get_by_id(self, entry_id: uuid.UUID) -> OpenServiceEntry | None:
        return (
            self.db.query(OpenServiceEntry)
            .filter(OpenServiceEntry.id == entry_id)
            .first()
        )

    def add(self, entry: OpenServiceEntry) -> OpenServiceEntry:
        self.db.add(entry)
        self.db.flush()
        return entry

    def flush(self) -> None:
        self.db.flush()

    def list_open(
        self,
        *,
        kind: str | None = None,
        wilaya_code: str | None = None,
        search: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[OpenServiceEntry]:
        """Open + active entries for the patient directory (ONE query).

        ``search`` matches name / specialty / clinic name (escaped LIKE).
        Ordered by name — distance sorting happens in the service, which
        needs the admin GPS of every candidate row anyway.
        """
        query = (
            self.db.query(OpenServiceEntry)
            .filter(
                OpenServiceEntry.is_active == True,  # noqa: E712
                OpenServiceEntry.is_open == True,  # noqa: E712
            )
        )
        if kind is not None:
            query = query.filter(OpenServiceEntry.kind == kind)
        if wilaya_code is not None:
            query = query.filter(OpenServiceEntry.wilaya_code == wilaya_code)
        if search:
            token = f"%{_escape_like_pattern(search.strip())}%"
            query = query.filter(
                or_(
                    OpenServiceEntry.name.like(token, escape="\\"),
                    OpenServiceEntry.specialty.like(token, escape="\\"),
                    OpenServiceEntry.clinic_name.like(token, escape="\\"),
                )
            )
        return (
            query.order_by(OpenServiceEntry.name.asc())
            .offset(offset)
            .limit(limit)
            .all()
        )

    def list_admin(
        self,
        *,
        kind: str | None = None,
        wilaya_code: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[OpenServiceEntry]:
        """All entries (any flag state) for the admin console."""
        query = self.db.query(OpenServiceEntry)
        if kind is not None:
            query = query.filter(OpenServiceEntry.kind == kind)
        if wilaya_code is not None:
            query = query.filter(OpenServiceEntry.wilaya_code == wilaya_code)
        return (
            query.order_by(OpenServiceEntry.created_at.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )
