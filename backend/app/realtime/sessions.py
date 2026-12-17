import logging
from uuid import UUID

from app.realtime.server import sio

logger = logging.getLogger(__name__)


async def disconnect_revoked_session(
    user_id: UUID,
    session_id: UUID,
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

        if identity.get("session_id") != str(session_id):
            continue

        try:
            await sio.emit(
                "session:revoked",
                {},
                to=sid,
            )
        except Exception:
            logger.exception("Session notification failed")
        finally:
            try:
                await sio.disconnect(sid)
            except Exception:
                logger.exception("Session disconnection failed")


async def disconnect_invalid_sessions(user_id: UUID) -> None:
    from app.realtime.auth import validate_connection_session

    for sid, _ in list(sio.manager.get_participants("/", f"user:{user_id}")):
        try:
            identity = await sio.get_session(sid)
        except KeyError:
            continue
        session_id = UUID(identity["session_id"])
        if not await validate_connection_session(user_id, session_id):
            await disconnect_revoked_session(user_id, session_id)
