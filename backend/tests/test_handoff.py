"""Inject PostgreSQL failure after PubAck on an isolated, seeded database."""
import asyncio
import os
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import nats
from sqlalchemy import select, text, update
from sqlalchemy.exc import DBAPIError

from app.core import config
from app.db.session import AsyncSessionLocal, engine
from app.messaging.mailbox.cleanup import address, clean_broker, sweep
from app.messaging.mailbox.jetstream import STREAM, Mailboxes, configuration
from app.messaging.models import Send
from app.messaging.outbox import flush
from app.messaging.service import Rejected, accept
from app.models import Acceptance, Target
from app.services.chat_key_service import load_key
from app.services.conversation_service import create_group_conversation, add_group_member
from app.services.session_service import create_session
from app.services.user_service import create_member
from tests.test_reliable import payload


async def main() -> None:
    assert os.environ["COMPOSE_PROJECT_NAME"].startswith("milimili-m64-test-")
    assert config.NATS_URL == "nats://" + os.environ["M64_NATS_ADDR"]
    assert config.NATS_URL.startswith("nats://127.0.0.1:")
    async with AsyncSessionLocal.begin() as db:
        users = [await create_member(db, f"handoff{i}", "test", secrets.token_hex(20))
                 for i in range(3)]
        sender = users[0]
        group = await create_group_conversation(db, sender.id, "test")
        for member in users[1:]:
            await add_group_member(db, group.id, sender.id, member.id)
        _, session = await create_session(db, sender.id, "web", uuid4())
    key_id, key = await load_key()
    req = Send.model_validate(await payload(str(group.id), str(sender.id), dict(key_id=key_id, key=key)))
    config.OUTBOX_BYTES = 1
    try:
        await accept(session.id, req)
    except Rejected as error:
        assert str(error) == "capacity"
    else:
        raise AssertionError("Byte quota bypass")
    config.OUTBOX_BYTES = 4096
    record, duplicate = await accept(session.id, req)
    assert not duplicate and record.sequence == 1
    nc = await nats.connect(config.NATS_URL, token=config.NATS_TOKEN)
    js = nc.jetstream()
    assert not await js.streams_info()
    broker = Mailboxes(js, configuration(window=1))
    await broker.ensure()
    async with AsyncSessionLocal.begin() as db:
        await db.execute(text("CREATE SEQUENCE test_handoff_count"))
        await db.execute(text("""
            CREATE FUNCTION fail_second() RETURNS trigger AS $$
            BEGIN
                IF NEW.state = 'queued' AND nextval('test_handoff_count') = 2 THEN
                    RAISE EXCEPTION 'injected post-publish rollback';
                END IF;
                RETURN NEW;
            END; $$ LANGUAGE plpgsql
        """))
        await db.execute(text("""
            CREATE TRIGGER handoff BEFORE UPDATE ON message_targets
            FOR EACH ROW EXECUTE FUNCTION fail_second()
        """))
    try:
        await flush(broker, record.id)
    except DBAPIError as error:
        assert 'injected post-publish rollback' in str(error)
    else:
        raise AssertionError("Expected failure")
    async with AsyncSessionLocal.begin() as db:
        saved = await db.get(Acceptance, record.id)
        assert saved.outbox and not saved.accepted
        states = list(await db.scalars(select(Target.state).where(Target.message_id == record.id)))
        assert sorted(states) == ["pending", "queued"]
    await asyncio.sleep(1.5)
    before = (await js.stream_info(STREAM)).state
    assert before.messages == 2
    await flush(broker, record.id)
    assert (await js.stream_info(STREAM)).state.last_seq == before.last_seq
    saved, duplicate = await accept(session.id, req)
    assert duplicate and saved.accepted and saved.outbox is None
    print("PASS bytes, sequence rollback, partial group PubAck, DB failure, recovery beyond dedup")
    async with AsyncSessionLocal.begin() as db:
        await db.execute(update(Acceptance).where(Acceptance.id == record.id).values(
            expires_at=datetime.now(timezone.utc)-timedelta(seconds=1)))
    async with AsyncSessionLocal() as db:
        row = await db.scalar(select(Target).where(Target.message_id == record.id))
    await broker.remove(address(row), row.stream_seq, uuid4())
    assert (await js.stream_info(STREAM)).state.messages == 2
    await sweep()
    await clean_broker(broker)
    assert (await js.stream_info(STREAM)).state.messages == 0
    async with AsyncSessionLocal.begin() as db:
        await db.execute(update(Acceptance).where(Acceptance.id == record.id).values(
            created_at=datetime.now(timezone.utc)-timedelta(days=38)))
    await sweep()
    async with AsyncSessionLocal() as db:
        assert not await db.get(Acceptance, record.id)
        assert not await db.scalar(select(Target.id).where(Target.message_id == record.id))
    print("PASS expired broker cleanup, metadata and target cascade")
    await nc.close()
    await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
