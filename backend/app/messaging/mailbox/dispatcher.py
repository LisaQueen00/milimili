from nats.aio.msg import Msg
from sqlalchemy import select

from app.db.session import AsyncSessionLocal
from app.messaging.mailbox.cleanup import lock_route, ENDED, eligible
from app.messaging.mailbox.jetstream import Mailbox, Mailboxes
from app.messaging.models import Event
from app.messaging.operations import inherited_plan
from app.messaging.outbox import publish
from app.messaging.service import device_target, devices, reserve
from app.models import Target
from app.resources.lifecycle import grant_devices


async def dispatch(broker: Mailboxes, box: Mailbox, msg: Msg) -> bool:
    event = Event.model_validate_json(msg.data)
    parents = (Target.message_id == event.id, Target.user_id == box.owner)
    children = select(Target).where(*parents, Target.device_id.is_not(None))
    async with AsyncSessionLocal.begin() as db:
        await lock_route(db, event.id)
        row = await db.scalar(select(Target).where(
            *parents, Target.device_id.is_(None)).with_for_update())
        if row and row.state == "pending":
            return False
        if not row or row.state in ENDED or row.stream_seq != msg.metadata.sequence.stream:
            return True
        if not await eligible(db, row):
            row.state = "cancelled"
            return True
        if row.state == "queued":
            if event.target_message_id:
                plan = await inherited_plan(db, event, row)
                if plan is None:
                    return False
                if not plan:
                    row.state = "cancelled"
                    return True
                await reserve(db, len(plan))
                db.add_all(plan)
            elif event.sender_id != box.owner:
                plan = await devices(db, box.owner)
                if not plan:
                    return False
                await reserve(db, len(plan))
                targets = [device_target(row, device) for device in plan]
                db.add_all(targets)
                if event.resource_ids:
                    await grant_devices(db, event.id, targets)
            row.state = "planned"
        tids = list(await db.scalars(children.with_only_columns(Target.id).where(
            Target.state == "pending").limit(32)))
        parent_id = row.id
    for tid in tids:
        if not await publish(broker, tid, msg.data):
            return False
    async with AsyncSessionLocal.begin() as db:
        parent = await db.get(Target, parent_id, with_for_update=True)
        if await db.scalar(children.where(Target.state == "pending").limit(1)):
            return False
        if parent.state == "planned":
            parent.state = "done"
        return True
