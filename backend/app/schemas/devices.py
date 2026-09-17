import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class DeviceRegister(BaseModel):
    platform: str = Field(..., min_length=1, max_length=16)
    token: str = Field(..., min_length=10, max_length=4096)
    app_version: str = Field(default="", max_length=64)


class DeviceUnregister(BaseModel):
    token: str = Field(..., min_length=10, max_length=4096)


class DeviceRead(BaseModel):
    id: uuid.UUID
    platform: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
