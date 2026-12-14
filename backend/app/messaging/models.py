from datetime import datetime, timezone
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, field_validator


class Message(BaseModel):
    id: UUID = Field(default_factory=uuid4)
    client_message_id: UUID
    conversation_id: UUID
    sender_id: UUID
    sequence: int | None = Field(default=None, ge=1)
    type: Literal["text"] = "text"
    content: str = Field(min_length=1, max_length=4096)
    created_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )

    @field_validator("content")
    @classmethod
    def validate_content(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Message content cannot be blank")

        return value