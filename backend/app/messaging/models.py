from base64 import b64decode, b64encode
from datetime import datetime
from typing import Literal
from uuid import UUID
from app.core.config import RESOURCE_REFERENCES

from pydantic import ValidationInfo, BaseModel, ConfigDict, Field, field_validator, model_validator


class Envelope(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    protocol_version: Literal[1, 2, 3, 4]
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
    operation: Literal["message.create", "message.update", "message.action", "message.feedback"] = "message.create"
    target_message_id: UUID | None = None
    revision: int = Field(default=0, strict=True, ge=0, le=2147483647)
    source_action_id: UUID | None = None
    closed: bool = Field(default=False, strict=True)
    resource_ids: list[str] = Field(default_factory=list, max_length=RESOURCE_REFERENCES, exclude_if=lambda ids: not ids)

    @field_validator("resource_ids")
    @classmethod
    def canonical_resources(cls, ids: list[str]) -> list[str]:
        if not ids or ids != sorted(set(ids)) or any(str(UUID(i)) != i for i in ids):
            raise ValueError("Invalid resource list")
        return ids

    @model_validator(mode="after")
    def route(self):
        create = self.operation == "message.create"
        if (self.envelope.protocol_version == 4) != bool(self.resource_ids) or (self.resource_ids and not create):
            raise ValueError("Invalid resource route")
        feedback = self.operation == "message.feedback"
        if (create != (self.target_message_id is None)
                or feedback != (self.source_action_id is not None)
                or (create and self.revision)
                or (self.operation in ("message.update", "message.feedback") and not self.revision)
                or (self.closed and self.operation != "message.update")
                or (not create and self.envelope.protocol_version == 1)):
            raise ValueError("Invalid message route")
        return self


class Event(Send):
    id: UUID
    sender_id: UUID
    sequence: int
    created_at: datetime
    expires_at: datetime


class Confirmation(BaseModel):
    model_config = ConfigDict(extra="forbid")
    message_id: UUID
    outcome: Literal[
        "saved", "discarded_by_local_policy", "discarded_by_history_policy",
        "rejected_invalid_content",
    ] = "saved"
