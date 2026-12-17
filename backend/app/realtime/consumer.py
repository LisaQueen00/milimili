import asyncio
from collections import defaultdict
from uuid import UUID

import nats
from nats.aio.msg import Msg
from socketio import AsyncServer
from sqlalchemy import select

from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.cleanup import lock_route, ENDED, eligible
from app.messaging.mailbox.jetstream import Mailbox
from app.messaging.models import Event
from app.messaging.service import authenticated
from app.models import Target


class Connections:
    def __init__(self) -> None:
        self.online: dict[Mailbox, dict[str, UUID]] = defaultdict(dict)
        self.inflight: dict[tuple[Mailbox, UUID], Msg] = {}
        self.wake = asyncio.Event()

    async def detach(self, sid: str) -> None:
        for box, sockets in list(self.online.items()):
            if sid not in sockets:
                continue
            leader = next(iter(sockets)) == sid
            del sockets[sid]
            if not sockets:
                del self.online[box]
            if leader:
                # Detach the whole batch before yielding to ACKs or a new leader.
                keys = [key for key in self.inflight if key[0] == box]
                detached = [self.inflight.pop(key) for key in keys]
                for msg in detached:
                    await self.release(msg)
            break
        self.wake.set()

    async def release(self, msg: Msg) -> None:
        if not msg.is_acked:
            try:
                await msg.nak(delay=1)
            except (OSError, nats.errors.Error):
                # The durable AckWait will also redeliver after a broker outage.
                self.wake.set()

    async def offer(self, sio: AsyncServer, box: Mailbox, msg: Msg) -> bool:
        event = Event.model_validate_json(msg.data)
        sockets = self.online.get(box)
        if not sockets:
            return False
        sid, session_id = next(iter(sockets.items()))
        async with AsyncSessionLocal.begin() as db:
            await lock_route(db, event.id)
            session = await authenticated(db, session_id, "chat:read")
            target = await db.scalar(select(Target).where(
                Target.message_id == event.id, Target.user_id == session.user_id,
                Target.device_id == session.device_id,
                Target.generation == session.device_generation,
            ).with_for_update())
            if target and target.state == "pending":
                return False
            if not target or target.state in ENDED or target.stream_seq != msg.metadata.sequence.stream:
                return True
            if not await eligible(db, target):
                target.state = "cancelled"
                return True
            target.state = "offered"
        if sid not in sockets:
            return False
        self.inflight[box, event.id] = msg
        await sio.emit("conversation:event", event.model_dump(mode="json"), to=sid)
        return False


connections = Connections()
