import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class AuditLogRead(BaseModel):
    """Admin-facing view of an immutable audit record.

    ``actor_name`` is resolved at READ time (batched, one query per
    page) from the current users table — never stored on the row, so
    audit writes stay immutable and best-effort. A deleted actor
    (SET NULL) or system action (actor None) yields ``None`` and the
    client falls back to the UUID / "not available" label.
    """

    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    actor_name: str | None = None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    details: str | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
