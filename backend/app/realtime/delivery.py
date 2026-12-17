from uuid import UUID

from socketio import AsyncServer

from app.db.session import AsyncSessionLocal
from app.messaging.receipts import visible_messages
from app.messaging.service import authenticated, Rejected
from app.models import Acceptance
from app.realtime.auth import validate_connection_session


async def deliver_to_user(
    sio: AsyncServer,
    user_id: UUID,
    event: str,
    data: dict,
) -> None:
    room = f"user:{user_id}"

    participants = list(
        sio.manager.get_participants("/", room)
    )

    for sid, _ in participants:
        try:
            identity = await sio.get_session(sid)
        except KeyError:
            continue

        if not await validate_connection_session(
            UUID(identity["user_id"]),
            UUID(identity["session_id"]),
        ):
            await sio.disconnect(sid)
            continue

        if event == "message:delivered":
            async with AsyncSessionLocal() as db:
                try:
                    session = await authenticated(db, UUID(identity["session_id"]), "chat:read")
                except Rejected:
                    continue
                if not await db.scalar(visible_messages(session.user_id).where(
                    Acceptance.id == UUID(data["message_id"])
                )):
                    continue

        await sio.emit(
            event,
            data,
            to=sid,
        )