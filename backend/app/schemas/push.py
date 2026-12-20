import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class PushSubscriptionKeys(BaseModel):
    p256dh: str = Field(..., min_length=10, max_length=255)
    auth: str = Field(..., min_length=5, max_length=255)


class PushSubscriptionCreate(BaseModel):
    endpoint: str = Field(..., min_length=10, max_length=2048)
    keys: PushSubscriptionKeys
    user_agent: str = Field(default="", max_length=512)


class PushSubscriptionRead(BaseModel):
    id: uuid.UUID
    endpoint: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PushSubscriptionDelete(BaseModel):
    endpoint: str = Field(..., min_length=10, max_length=2048)


class VapidPublicKeyRead(BaseModel):
    public_key: str
