"""Exercise handoff before upstream ACK with actual offline device queues."""
import asyncio
import os
from dataclasses import replace
from uuid import UUID, uuid4

import nats
from nats.js.api import StreamConfig
from nats.js.errors import APIError

from app.messaging.mailbox.jetstream import STREAM, Mailbox, Mailboxes, configuration


async def main() -> None:
    addr = os.environ["M64_NATS_ADDR"]
    assert addr.startswith("127.0.0.1:")
    nc = await nats.connect(f"nats://{addr}", token=os.environ["NATS_TOKEN"],
                            allow_reconnect=False)
    js = nc.jetstream()
    assert not await js.streams_info()
    broker = Mailboxes(js, configuration(100, 4 << 20, 2), ack_wait=1)
    await broker.ensure()
    owner = Mailbox(uuid4())
    msg_id = uuid4()
    data = os.urandom(512)
    first = await broker.admit(owner, msg_id, data)
    assert first and (await broker.publish(owner, msg_id, data)).duplicate
    device = Mailbox(uuid4(), 1)
    copy = await broker.publish(device, msg_id, data)
    assert not copy.duplicate
    await broker.remove(device, copy.seq, msg_id)
    sub = await broker.subscribe(owner)
    m, = await sub.fetch(1, timeout=3)
    await m.nak(delay=.2)
    m, = await sub.fetch(1, timeout=3)
    assert m.metadata.num_delivered == 2
    await sub.unsubscribe()
    sub = await broker.subscribe(owner)
    m, = await sub.fetch(1, timeout=3)
    assert m.metadata.num_delivered == 3
    await m.ack_sync()
    await sub.unsubscribe()
    await asyncio.sleep(2.2)
    later = await broker.publish(owner, msg_id, data)
    assert not later.duplicate
    await broker.remove(owner, later.seq, msg_id)
    print("PASS durable, NAK, AckWait, dedup window, targeted delete")

    async def count(name: str) -> int:
        return (await js.stream_info(name)).state.messages

    async def trial(label: str, users: str, devices: str, lanes: int, width: int) -> None:
        # The other users have no devices yet. No device consumers run during fan-out.
        ids = [uuid4() for _ in range(70)]
        for i, mid in enumerate(ids):
            if users == STREAM:
                assert await broker.admit(Mailbox(mid), mid, data)
            else:
                await js.publish(f"{label}.user.{i}", data)
        if users == STREAM:
            assert await broker.admit(owner, uuid4(), data) is None
        pending = []
        for i in range(lanes):
            if users == STREAM:
                reader = await broker.subscribe(Mailbox(ids[i]))
            else:
                reader = await js.pull_subscribe(f"{label}.user.{i}", durable=f"{label}_{i}")
            item, = await reader.fetch(1, timeout=2)
            pending.append(item)

        async def send(i: int, j: int) -> bool:
            try:
                if devices == STREAM:
                    await broker.publish(Mailbox(UUID(int=1+i*width+j), 1), ids[i], data)
                else:
                    await js.publish(f"{label}.device.{i}.{j}", data)
                return True
            except APIError as error:
                if "maximum messages" not in str(error).lower():
                    raise
                return False

        complete = [0] * lanes
        if label.startswith("serial"):
            for i in range(lanes):
                for j in range(width):
                    if not await send(i, j):
                        break
                    complete[i] += 1
                if complete[i] == width:
                    await pending[i].ack_sync()
                    await asyncio.sleep(.05)
        else:
            for j in range(width):
                results = await asyncio.gather(*(send(i, j) for i in range(lanes)))
                for i, ok in enumerate(results):
                    complete[i] += int(ok)
                    if complete[i] == width:
                        await pending[i].ack_sync()
            if label == "one":
                for i in range(lanes):
                    if complete[i] < width:
                        await asyncio.sleep(.05)
                        assert await send(i, complete[i])
                        complete[i] += 1
                        await pending[i].ack_sync()
        await asyncio.sleep(.15)
        print(label, "published", complete, "user ACKs", complete.count(width),
              "stream counts", [await count(n) for n in sorted({users, devices})])
        if label == "single":
            assert sum(complete) == 30 and max(complete) < width
            assert await count(STREAM) == 100
            assert not await send(0, complete[0])
            assert not await send(0, complete[0])
            # Release exactly one device slot, then complete each blocked handoff.
            consumer = await broker.subscribe(Mailbox(UUID(int=1), 1))
            item, = await consumer.fetch(1, timeout=2)
            await item.ack_sync()
            await asyncio.sleep(.1)
            for i in range(lanes):
                assert await send(i, complete[i])
                await pending[i].ack_sync()
                await asyncio.sleep(.05)
            assert await count(STREAM) == 99
            print("single after one device ACK: all upstream ACKs completed")
        elif label == "serial100":
            assert complete == [6, 6, 6, 6, 6, 5]
            assert not await send(5, 5)
        elif label == "split":
            assert sum(complete) == 30 and max(complete) < width
        else:
            assert min(complete) == width

    await trial("single", STREAM, STREAM, 6, 6)
    for label, limits in (
        ("serial100", (100,)), ("serial101", (101,)), ("one", (101,)),
        ("split", (70, 30)), ("extra", (70, 36)), ("shared", (106,)),
    ):
        names = []
        for index, limit in enumerate(limits):
            name = f"{label}_{index}"
            names.append(name)
            subjects = ([f"{label}.>"] if len(limits) == 1 else
                        [f"{label}.user.*" if index == 0 else f"{label}.device.*.*"])
            config: StreamConfig = replace(configuration(limit, 4 << 20), name=name, subjects=subjects)
            await js.add_stream(config=config)
        await trial(label, names[0], names[-1], 6, 6)
    assert os.environ["COMPOSE_PROJECT_NAME"].startswith("milimili-m64-test-")
    await js.delete_stream(STREAM)
    await nc.close()


if __name__ == "__main__":
    asyncio.run(main())
