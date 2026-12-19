import asyncio
import logging
from uuid import UUID

import socketio
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from nats.errors import Error as BrokerError

from app.core.config import ALLOWED_ORIGINS, ALLOW_LOCAL_HTTP, SOCKET_PROTOCOL
from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.jetstream import Mailbox
from app.messaging.models import Confirmation, Send
from app.messaging.receipts import confirm
from app.messaging.service import accept, authenticated, Rejected
from app.models import Acceptance
from app.realtime.auth import authenticate_connection, validate_connection_session
from app.realtime.consumer import connections
from app.realtime.delivery import deliver_to_user

sio = socketio.AsyncServer(
    async_mode="asgi", cors_allowed_origins=sorted(ALLOWED_ORIGINS),
    cors_credentials=False, max_http_buffer_size=65536,
)
log = logging.getLogger(__name__)
key_id: str | None = None


@sio.event
async def connect(sid, environ, auth):
    scope = environ.get("asgi.scope", {})
    if scope.get("scheme") not in ("wss", "https") and not (
        ALLOW_LOCAL_HTTP and (scope.get("client") or (None,))[0] in ("127.0.0.1", "::1")
        and environ.get("HTTP_HOST", "").split(":")[0] in ("localhost", "127.0.0.1")
    ):
        return False
    if not isinstance(auth, dict) or not key_id:
        return False
    version = auth.get("protocol_version")
    if type(version) is not int or version != SOCKET_PROTOCOL:
        raise socketio.exceptions.ConnectionRefusedError("protocol_upgrade_required")
    if not auth.get("proof"):
        raise socketio.exceptions.ConnectionRefusedError("client_upgrade_required")
    identity = await authenticate_connection(environ, auth)
    if identity is None:
        return False
    uid, session_id = identity
    if auth.get("account", str(uid)) != str(uid):
        return False
    try:
        async with AsyncSessionLocal() as db:
            session = await authenticated(db, session_id, "chat:read")
            box = Mailbox(session.device_id, session.device_generation)
    except Rejected:
        return False
    await sio.save_session(sid, dict(user_id=str(uid), session_id=str(session_id), box=box))
    await sio.enter_room(sid, f"user:{uid}")
    if not await validate_connection_session(uid, session_id):
        await sio.leave_room(sid, f"user:{uid}")
        return False
    connections.online[box][sid] = session_id
    connections.wake.set()


@sio.event
async def disconnect(sid, reason):
    await connections.detach(sid)


@sio.on("conversation:send")
async def send_conversation_event(sid, data):
    if not isinstance(data, dict) or "envelope" not in data or "content" in data:
        return dict(ok=False, error="protocol_upgrade_required")
    try:
        request = Send.model_validate(data)
        if request.envelope.key_id != key_id:
            raise Rejected("unknown_key")
        identity = await sio.get_session(sid)
        record, duplicate = await accept(UUID(identity["session_id"]), request)
        connections.wake.set()
        for _ in range(12):
            if record.accepted:
                return dict(ok=True, duplicate=duplicate, message_id=str(record.id),
                            expires_at=record.expires_at.isoformat(),
                            sequence=record.sequence, created_at=record.created_at.isoformat())
            if record.outbox is None:
                raise Rejected("cancelled")
            await asyncio.sleep(.15)
            async with AsyncSessionLocal() as db:
                record = await db.get(Acceptance, record.id)
        return dict(ok=False, error="pending")
    except ValidationError:
        return dict(ok=False, error="invalid_payload")
    except Rejected as error:
        return dict(ok=False, error=str(error))
    except (SQLAlchemyError, KeyError):
        return dict(ok=False, error="unknown")


@sio.on("message:ack")
async def acknowledge_message(sid, data):
    try:
        ack = Confirmation.model_validate(data)
        identity = await sio.get_session(sid)
        duplicate, sender, receipt = await confirm(UUID(identity["session_id"]), ack)
    except ValidationError:
        return dict(ok=False, error="invalid_payload")
    except Rejected as error:
        return dict(ok=False, error=str(error))
    except (SQLAlchemyError, KeyError):
        return dict(ok=False, error="unknown")
    msg = connections.inflight.pop((identity["box"], ack.message_id), None)
    if msg and not msg.is_acked:
        try:
            await msg.ack_sync(timeout=2)
        except (BrokerError, TimeoutError, OSError) as error:
            log.warning("ACK recovery %s %s", ack.message_id, type(error).__name__)
    connections.wake.set()
    if receipt:
        await deliver_to_user(sio, sender, "message:delivered", receipt)
    return dict(ok=True, duplicate=duplicate)
