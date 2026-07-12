import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict


class AuditLogRead(BaseModel):
    """Admin-facing view of an immutable audit record."""

    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    details: str | None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
