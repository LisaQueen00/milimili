from hashlib import sha256
from datetime import datetime
from uuid import UUID

from app.messaging.models import Send


def fingerprint(request: Send) -> bytes:
    data = request.envelope if request.envelope.protocol_version == 1 else request
    return sha256(data.model_dump_json().encode()).digest()


def fresh(identifier: UUID, now: datetime) -> bool:
    # UUIDv7 embeds creation time so a replay cannot resurrect a pruned key.
    age = now.timestamp() - (identifier.int >> 80) / 1000
    return identifier.version == 7 and -300 <= age < 30 * 86400
