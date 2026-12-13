from uuid import UUID

from socketio import AsyncServer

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

        await sio.emit(
            event,
            data,
            to=sid,
        )