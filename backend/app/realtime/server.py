from uuid import UUID

from app.db.session import AsyncSessionLocal
from app.realtime.auth import validate_connection_session, authenticate_connection
from app.realtime.delivery import deliver_to_user
from app.services.conversation_service import (
    ConversationAccessDeniedError,
    get_conversation_recipient_ids,
)

import socketio

from app.core.config import ALLOWED_ORIGINS


sio = socketio.AsyncServer(
    async_mode="asgi",
    cors_allowed_origins=sorted(ALLOWED_ORIGINS),
    cors_credentials=True,
)


@sio.event
async def connect(sid, environ, auth):
    identity = await authenticate_connection(environ)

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

        conversation_id = UUID(data["conversation_id"])
        content = data["content"]

        if not isinstance(content, str):
            raise ValueError

        if not content.strip() or len(content) > 4096:
            raise ValueError

    except (KeyError, ValueError, TypeError, AttributeError):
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

    event_data = {
        "conversation_id": str(conversation_id),
        "sender_id": str(user_id),
        "content": content,
    }

    for recipient_id in recipient_ids:
        await deliver_to_user(
            sio,
            recipient_id,
            "conversation:event",
            event_data,
        )

    return {"ok": True}