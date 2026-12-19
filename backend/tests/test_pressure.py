"""Small real quotas, real process death and a dedicated NATS container."""
import asyncio
import os
import secrets
import socket
import sys
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import httpx
import nats
import socketio
from sqlalchemy import func, select, update

from app.db.session import AsyncSessionLocal, engine
from app.messaging.mailbox.cleanup import sweep
from app.messaging.mailbox.jetstream import STREAM
from app.models import Acceptance, Target
from app.services.user_service import create_member
from tests.test_reliable import payload


async def compose(*args: str) -> str:
    assert os.environ["COMPOSE_PROJECT_NAME"].startswith("milimili-m64-test-")
    process = await asyncio.create_subprocess_exec("docker", "compose", *args, stdout=-1)
    out, _ = await process.communicate()
    assert process.returncode == 0
    return out.decode().strip()


async def main() -> None:
    assert os.environ["M64_TEST_ADDR"].startswith("127.0.0.1:")
    secret = secrets.token_hex(24)
    async with AsyncSessionLocal.begin() as db:
        sender, recipient = [await create_member(db, u, u, secret)
                             for u in ("pressures", "pressurer")]
    server = None
    clients = []
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    base = f"http://127.0.0.1:{sock.getsockname()[1]}"
    http = httpx.AsyncClient(base_url=base)

    async def start():
        nonlocal server
        addr = await compose("port", "nats", "4222")
        assert addr.startswith("127.0.0.1:")
        url = f"nats://{addr}"
        env = dict(os.environ, NATS_URL=url, STREAM_COUNT="4", INBOUND_PERCENT="75",
                   OUTBOX_COUNT="2", OUTBOX_BYTES="1800", DEDUP_WINDOW="2")
        server = await asyncio.create_subprocess_exec(
            sys.executable, "-m", "uvicorn", "main:socket_app", "--fd", str(sock.fileno()),
            "--no-access-log", "--log-level", "warning", pass_fds=(sock.fileno(),), env=env)
        for _ in range(60):
            try:
                if (await http.get("/", timeout=.5)).status_code == 200:
                    return await nats.connect(url, token=env["NATS_TOKEN"], allow_reconnect=False)
            except httpx.HTTPError:
                await asyncio.sleep(.1)
        raise RuntimeError("Backend start timeout")

    async def login(user, install):
        r = await http.post("/auth/login", json=dict(username=user.username, password=secret,
                            installation_id=str(install), auth_mode="bearer"))
        return r.json()["token"]

    async def connect(token):
        client = socketio.AsyncClient(reconnection=False)
        clients.append(client)
        q = asyncio.Queue()
        client.on("conversation:event", q.put)
        await client.connect(base, auth={"token": token, "protocol_version": 3},
                             transports=["websocket"])
        return client, q

    async def until(predicate, timeout=18):
        async with asyncio.timeout(timeout):
            while True:
                async with AsyncSessionLocal() as db:
                    if await db.scalar(predicate):
                        return
                await asyncio.sleep(.3)

    try:
        nc = await start()
        token = await login(sender, uuid4())
        tokens = [await login(recipient, uuid4()) for _ in range(4)]
        headers = {"Authorization": "Bearer " + token}
        key = (await http.post("/auth/chat-key", headers=headers)).json()
        cid = (await http.post("/conversations/direct", headers=headers,
                               json={"target_user_id": str(recipient.id)})).json()["id"]
        a, _ = await connect(token)
        reqs = [await payload(cid, str(sender.id), key) for _ in range(7)]
        first = await a.call("conversation:send", reqs[0])
        assert first["ok"]
        mid = UUID(first["message_id"])
        await until(select(func.count() == 3).select_from(Target).where(
            Target.message_id == mid, Target.device_id.is_not(None), Target.state == "queued"))
        js = nc.jetstream()
        assert (await js.stream_info(STREAM)).state.messages == 4
        for i in range(1, 5):
            raw = await js.get_msg(STREAM, seq=i)
            assert b"m64-test-canary" not in raw.data and key["key"].encode() not in raw.data
        results = await asyncio.gather(*(a.call("conversation:send", req) for req in reqs[1:]))
        errors = [r["error"] for r in results]
        assert errors.count("capacity") == 4 and errors.count("pending") == 2, errors
        async with AsyncSessionLocal() as db:
            rows = list(await db.scalars(select(Acceptance).where(Acceptance.outbox.is_not(None))))
            assert len(rows) == 2 and sum(len(r.outbox) for r in rows) <= 1800
            assert all(b"m64-test-canary" not in r.outbox for r in rows)
            assert not await db.scalar(select(Target.delivered_at).where(Target.message_id == mid))
        print("PASS full stream 4/4, 3/4 copies, 6 concurrent sends: 2 pending, 4 capacity")
        await nc.close()
        server.kill()
        await server.wait()
        await compose("kill", "-s", "SIGKILL", "nats")
        await compose("start", "nats")
        await asyncio.sleep(2.2)
        nc = await start()
        assert (await nc.jetstream().stream_info(STREAM)).state.messages == 4
        a, _ = await connect(token)
        assert (await a.call("conversation:send", reqs[0]))["message_id"] == str(mid)
        assert (await http.post("/auth/chat-key", headers=headers)).json() == key
        # Connect all devices, consume only one copy until the original parent finishes.
        consumers = [await connect(t) for t in tokens]
        for _ in range(50):
            if any(not q.empty() for _, q in consumers):
                break
            await asyncio.sleep(.2)
        client, q = next((c, q) for c, q in consumers if not q.empty())
        event = await q.get()
        assert event["id"] == str(mid)
        assert (await client.call("message:ack", {"message_id": str(mid)}))["ok"]
        await until(select(Target.state == "done").where(Target.message_id == mid,
                    Target.device_id.is_(None)))
        print("PASS process and NATS SIGKILL, key stable, capacity release resumed original plan")
        for client, _ in consumers:
            await client.disconnect()
        async with AsyncSessionLocal.begin() as db:
            await db.execute(update(Acceptance).where(Acceptance.id == mid).values(
                expires_at=datetime.now(timezone.utc) - timedelta(seconds=1)))
        await sweep()
        await until(select(func.count() >= 1).select_from(Acceptance).where(
            Acceptance.accepted, Acceptance.id != mid))
        assert (await a.call("conversation:send", reqs[0]))["error"] == "expired"
        print("PASS expiry frees capacity, expired replay rejected")
        for t in tokens:
            await http.post("/auth/logout", headers={"Authorization": "Bearer " + t})
        await sweep()
        await until(select(func.count() == 0).select_from(Acceptance).where(
            Acceptance.outbox.is_not(None)))
        for row in rows:
            original = next(r for r in reqs if r["client_message_id"] == str(row.client_message_id))
            result = await a.call("conversation:send", original)
            assert result["message_id"] == str(row.id) and result["sequence"] == row.sequence
        print("PASS generation cancellation, original identities after recovery")
        await nc.close()
    finally:
        for client in clients:
            await client.disconnect()
        if server and server.returncode is None:
            server.terminate()
            await server.wait()
        sock.close()
        await http.aclose()
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
