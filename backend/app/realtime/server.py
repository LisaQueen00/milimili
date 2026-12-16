from uuid import UUID

from app.db.session import AsyncSessionLocal
from app.realtime.auth import validate_connection_session, authenticate_connection
from app.realtime.delivery import deliver_to_user
from app.services.conversation_service import (
    ConversationAccessDeniedError,
    get_conversation_recipient_ids,
)

import socketio
from pydantic import ValidationError

from app.core.config import ALLOWED_ORIGINS

from app.messaging.models import Message
from app.messaging.service import (
    MessageIDConflictError,
    message_service,
)
from app.messaging.receipts import receipt_manager

sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=sorted(ALLOWED_ORIGINS),
    cors_credentials=True,
)


@sio.event
async def connect(sid, environ, auth):
    identity = await authenticate_connection(environ, auth)

    if identity is None:
        return False

    user_id, session_id = identity

    await sio.save_session(
        sid,
        {
            "user_id": str(user_id),
            "session_id": str(session_id),
        },
    )

    await sio.enter_room(
        sid,
        f"user:{user_id}",
    )

    print(f"Connection established: {sid}, user: {user_id}")

@sio.event
async def disconnect(sid, reason):
    print(f"Connection closed: {sid}, reason: {reason}")


@sio.on("conversation:send")
async def send_conversation_event(sid, data):
    identity = await sio.get_session(sid)

    user_id = UUID(identity["user_id"])
    session_id = UUID(identity["session_id"])

    if not await validate_connection_session(
        user_id,
        session_id,
    ):
        await sio.disconnect(sid)
        return {"ok": False, "error": "unauthorized"}

    try:
        if not isinstance(data, dict):
            raise ValueError

        message = Message(
            client_message_id=data["client_message_id"],
            conversation_id=data["conversation_id"],
            sender_id=user_id,
            type=data.get("type", "text"),
            content=data["content"],
        )

        conversation_id = message.conversation_id

    except (KeyError, ValueError, ValidationError):
        return {"ok": False, "error": "invalid_payload"}

    try:
        async with AsyncSessionLocal() as db:
            recipient_ids = await get_conversation_recipient_ids(
                db,
                conversation_id,
                user_id,
            )

    except ConversationAccessDeniedError:
        return {"ok": False, "error": "access_denied"}

    try:
        acceptance = message_service.accept(
            message=message,
            recipient_ids=set(recipient_ids),
        )

    except MessageIDConflictError:
        return {
            "ok": False,
            "error": "message_id_conflict",
        }

    message = acceptance.message

    if acceptance.duplicate:
        return {
            "ok": True,
            "duplicate": True,
            "message_id": str(message.id),
            "sequence": message.sequence,
        }

    event_data = message.model_dump(mode="json")

    for recipient_id in recipient_ids:
        await deliver_to_user(
            sio,
            recipient_id,
            "conversation:event",
            event_data,
        )

    return {
        "ok": True,
        "duplicate": False,
        "message_id": str(message.id),
        "sequence": message.sequence,
    }


@sio.on("message:ack")
async def acknowledge_message(sid, data):
    identity = await sio.get_session(sid)

    user_id = UUID(identity["user_id"])
    session_id = UUID(identity["session_id"])

    if not await validate_connection_session(
        user_id,
        session_id,
    ):
        await sio.disconnect(sid)
        return {"ok": False, "error": "unauthorized"}

    try:
        if not isinstance(data, dict):
            raise ValueError

        message_id = UUID(data["message_id"])

    except (KeyError, ValueError, TypeError, AttributeError):
        return {"ok": False, "error": "invalid_payload"}

    receipt = receipt_manager.get(message_id)

    if receipt is None or user_id not in receipt.recipient_ids:
        return {
            "ok": False,
            "error": "receipt_not_available",
        }

    updated = receipt_manager.acknowledge(
        message_id,
        user_id,
    )

    if updated:
        event_data = {
            "message_id": str(message_id),
            "conversation_id": str(receipt.conversation_id),
            "recipient_id": str(user_id),
            "delivered_at": receipt.delivered_at[
                user_id
            ].isoformat(),
        }

        await deliver_to_user(
            sio,
            receipt.sender_id,
            "message:delivered",
            event_data,
        )

    return {
        "ok": True,
        "duplicate": not updated,
    }