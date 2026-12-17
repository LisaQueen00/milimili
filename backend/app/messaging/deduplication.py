from hashlib import sha256
from datetime import datetime
from uuid import UUID

from app.messaging.models import Send


def fingerprint(request: Send) -> bytes:
    return sha256(request.envelope.model_dump_json().encode()).digest()


def fresh(identifier: UUID, now: datetime) -> bool:
    # UUIDv7 embeds creation time so a replay cannot resurrect a pruned key.
    age = now.timestamp() - (identifier.int >> 80) / 1000
    return identifier.version == 7 and -300 <= age < 30 * 86400
