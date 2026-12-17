from base64 import b64decode, b64encode
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import ValidationInfo, BaseModel, ConfigDict, Field, field_validator


class Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    protocol_version: Literal[1]
    key_id: str = Field(pattern="^[0-9a-f]{64}$")
    nonce: str = Field(min_length=16, max_length=16)
    ciphertext: str = Field(min_length=24, max_length=43692)

    @field_validator("protocol_version", mode="before")
    @classmethod
    def integer_version(cls, value: object) -> int:
        if type(value) is not int:
            raise ValueError("Invalid protocol version")
        return value

    @field_validator("nonce", "ciphertext")
    @classmethod
    def canonical(cls, value: str, info: ValidationInfo) -> str:
        raw = b64decode(value, validate=True)
        if b64encode(raw).decode() != value or (
            len(raw) != 12 if info.field_name == "nonce" else not 16 < len(raw) <= 32768
        ):
            raise ValueError("Invalid envelope")
        return value


class Send(BaseModel):
    model_config = ConfigDict(extra="forbid")
    client_message_id: UUID
    conversation_id: UUID
    envelope: Envelope


class Event(Send):
    id: UUID
    sender_id: UUID
    sequence: int
    created_at: datetime
    expires_at: datetime


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message_id: UUID
    outcome: Literal["saved", "discarded_by_local_policy"] = "saved"
