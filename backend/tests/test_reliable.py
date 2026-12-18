"""Real HTTP/Socket.IO over an ephemeral loopback port. Run via integration.sh."""
import asyncio
import os
import secrets
import socket
import time
from uuid import UUID, uuid4

import httpx
import socketio
import uvicorn
from sqlalchemy import select

from app.db.session import AsyncSessionLocal, engine
from app.models import Acceptance, Target
from app.services.user_service import create_member
from main import socket_app
from app.services.conversation_service import (
    add_group_member, create_group_conversation, leave_group, remove_group_member, dissolve_group,
)
from app.messaging.mailbox.cleanup import sweep


def identifier() -> str:
    return str(UUID(int=(int(time.time() * 1000) << 80) | (7 << 76)
                    | (uuid4().int & ((1 << 76) - 1))))


async def payload(cid, sender, key, version=1):
    import json
    mid = identifier()
    proc = await asyncio.create_subprocess_exec(
        "node", "--input-type=module", "-e", """
        import fs from 'node:fs'
        import {gzipSync} from 'node:zlib'
        const [cid, mid, sender, {key_id, key}, version] = JSON.parse(fs.readFileSync(0))
        const k = await crypto.subtle.importKey('raw', Buffer.from(key,'base64'),
          'AES-GCM', false, ['encrypt'])
        const iv = crypto.getRandomValues(new Uint8Array(12))
        const enc = new TextEncoder()
        let body=enc.encode(JSON.stringify({type:'text',content:'m64-test-canary'}))
        const aad=[version,key_id,cid,mid,sender]
        if(version===3){
          aad.push('message.create',null,0,null,false)
          body=enc.encode(JSON.stringify({version:1,operation:'message.create',type:'text',content:'a'.repeat(2048)}))
          body=Buffer.concat([Buffer.from([1,body.length>>8,body.length&255]),gzipSync(body)])
        }
        const ct = await crypto.subtle.encrypt({name:'AES-GCM',iv,
          additionalData:enc.encode(JSON.stringify(aad))},k,body)
        console.log(JSON.stringify({protocol_version:version,key_id,
          nonce:Buffer.from(iv).toString('base64'),ciphertext:Buffer.from(ct).toString('base64')}))
        """, stdin=-1, stdout=-1)
    result, _ = await proc.communicate(json.dumps([cid, mid, sender, key, version]).encode())
    return dict(conversation_id=cid, client_message_id=mid, envelope=json.loads(result))


async def main() -> None:
    assert os.environ["M64_TEST_ADDR"].startswith("127.0.0.1:")
    password = secrets.token_hex(24)
    async with AsyncSessionLocal.begin() as db:
        sender, receiver = [await create_member(db, name, name, password)
                            for name in ("m64sender", "m64receiver")]
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    base = f"http://127.0.0.1:{sock.getsockname()[1]}"
    server = uvicorn.Server(uvicorn.Config(socket_app, access_log=False, log_level="warning"))
    task = asyncio.create_task(server.serve(sockets=[sock]))
    clients = []
    http = httpx.AsyncClient(base_url=base)

    async def login(user, installation=None):
        r = await http.post("/auth/login", json=dict(
            username=user.username, password=password, auth_mode="bearer",
            installation_id=str(installation or uuid4())))
        assert r.status_code == 200, r.status_code
        return r.json()["token"]

    async def connect(token):
        client = socketio.AsyncClient(reconnection=False)
        clients.append(client)
        events = asyncio.Queue()
        client.on("conversation:event", events.put)
        from app.core.config import SOCKET_PROTOCOL
        await client.connect(base, auth={"token": token, "protocol_version": SOCKET_PROTOCOL},
                             transports=["websocket"])
        return client, events

    async def get(queue):
        return await asyncio.wait_for(queue.get(), 12)

    try:
        while not server.started:
            if task.done():
                raise RuntimeError("Server did not start")
            await asyncio.sleep(.1)
        token = await login(sender)
        headers = {"Authorization": "Bearer " + token}
        key = (await http.post("/auth/chat-key", headers=headers)).json()
        if not os.environ.get("RESOURCE_ROOT"):
            assert "resource_limits" not in key and key["socket_protocol"] == 3
            assert (await http.post("/resources/uploads", headers=headers, json={})).status_code == 404
            print("PASS disabled resources")
        cid = (await http.post("/conversations/direct", headers=headers,
                               json={"target_user_id": str(receiver.id)})).json()["id"]
        if os.getenv("M66_CLIENT"):
            import json
            users = [dict(id=str(sender.id), token=token), dict(id=str(receiver.id), token=await login(receiver))]
            proc = await asyncio.create_subprocess_exec(
                "node", "tests/resource-client.mjs", cwd="../frontend", stdin=-1)
            await proc.communicate(json.dumps(dict(
                base=base, port=os.environ["M64_WEB_PORT"], cid=cid, users=users,
            )).encode())
            assert proc.returncode == 0
            return
        if os.getenv("RESOURCE_ROOT"):
            from tests.test_resources import exercise
            await exercise(http, headers, key, cid, sender, receiver, login, connect, get, token)
            return
        if os.getenv("M65_ROUNDS"):
            import json
            rounds = int(os.environ["M65_ROUNDS"])
            assert 1 <= rounds <= 200
            proc = await asyncio.create_subprocess_exec(
                "node", "tests/manual-a2ui.mjs", "--isolated", cwd="../frontend", stdin=-1)
            await proc.communicate(json.dumps(dict(
                base=base, port=os.environ["M64_WEB_PORT"], cid=cid, rounds=rounds,
                users=[dict(username=u.username, password=password) for u in (sender, receiver)],
            )).encode())
            assert proc.returncode == 0
            return
        if os.getenv("M65_TEST"):
            import json
            receiver_token = await login(receiver)
            producer, _ = await connect(token)
            old = await payload(cid, str(sender.id), key)
            published = await producer.call("conversation:send", old)
            assert published["ok"]
            compressed = await payload(cid, str(sender.id), key, 3)
            accepted = await producer.call("conversation:send", compressed)
            retry = await producer.call("conversation:send", compressed)
            assert accepted["ok"] and retry["duplicate"] and retry["message_id"] == accepted["message_id"]
            await producer.disconnect()
            legacy = socketio.AsyncClient(reconnection=False)
            try:
                await legacy.connect(base, auth={"token": receiver_token, "protocol_version": 2},
                                     transports=["websocket"])
            except socketio.exceptions.ConnectionError:
                print("PASS old handshake refused before consumption")
            else:
                await legacy.disconnect()
                raise AssertionError("old handshake allowed")
            upgraded, backlog = await connect(receiver_token)
            delivered = await get(backlog)
            assert delivered["id"] == published["message_id"]
            assert delivered["envelope"] == old["envelope"]
            assert (await upgraded.call("message:ack", {"message_id": delivered["id"]}))["ok"]
            delivered = await get(backlog)
            assert delivered["id"] == accepted["message_id"]
            assert delivered["envelope"] == compressed["envelope"]
            assert (await upgraded.call("message:ack", {"message_id": delivered["id"]}))["ok"]
            await upgraded.disconnect()
            print("PASS compatible unconsumed envelope retained across rejected old handshake")
            async with AsyncSessionLocal.begin() as db:
                observer = await create_member(db, "m65observer", "observer", password)
                group = await create_group_conversation(db, sender.id, "test")
                await add_group_member(db, group.id, sender.id, receiver.id)
                await add_group_member(db, group.id, sender.id, observer.id)
                cid = str(group.id)
            users = [dict(id=str(sender.id), token=token),
                     dict(id=str(receiver.id), token=receiver_token),
                     dict(id=str(observer.id), token=await login(observer)),
                     dict(id=str(receiver.id), token=await login(receiver)),
                     dict(id=str(sender.id), token=await login(sender))]
            proc = await asyncio.create_subprocess_exec(
                "node", "tests/a2ui.mjs", cwd="../frontend", stdin=-1)
            await proc.communicate(json.dumps(dict(
                base=base, port=os.environ["M64_WEB_PORT"], users=users, cid=cid, key=key,
            )).encode())
            assert proc.returncode == 0
            return
        a, mine = await connect(token)
        sync_token = await login(sender)
        req = await payload(cid, str(sender.id), key)
        assert not (await a.call("conversation:send", {"content": ""}))["ok"]
        invalid = dict(req, envelope=dict(req["envelope"], protocol_version=True))
        assert (await a.call("conversation:send", invalid))["error"] == "invalid_payload"
        result = await a.call("conversation:send", req, timeout=8)
        assert result["ok"], result.get("error")
        mid = result["message_id"]
        again = await a.call("conversation:send", req)
        assert again["duplicate"] and again["message_id"] == mid
        bad = await payload(cid, str(sender.id), key)
        bad["client_message_id"] = req["client_message_id"]
        assert (await a.call("conversation:send", bad))["error"] == "message_id_conflict"
        async with AsyncSessionLocal() as db:
            assert (await db.get(Acceptance, UUID(mid))).outbox is None
            parent = await db.scalar(select(Target).where(
                Target.message_id == UUID(mid), Target.user_id == receiver.id))
            assert parent.state == "queued"
        print("PASS accepted without devices, dedup, conflict, outbox cleared")
        sync, copies = await connect(sync_token)
        assert (await get(copies))["id"] == mid
        ack = {"message_id": mid}
        assert (await sync.call("message:ack", ack))["ok"]
        assert (await http.post("/messages/receipts", headers=headers, json=[mid])).json() == []
        assert not (await a.call("message:ack", ack))["ok"]
        assert mine.empty()
        print("PASS sender sync, no false receipt")
        installation = uuid4()
        rtoken = await login(receiver, installation)
        b, first = await connect(rtoken)
        c, second = await connect(rtoken)
        event = await get(first)
        assert event["id"] == mid and event["envelope"] == req["envelope"]
        await b.disconnect()
        assert (await get(second))["id"] == mid
        assert (await c.call("message:ack", ack))["ok"]
        assert (await c.call("message:ack", ack))["duplicate"]
        conflict = dict(ack, outcome="discarded_by_local_policy")
        assert not (await c.call("message:ack", conflict))["ok"]
        receipts = (await http.post("/messages/receipts", headers=headers, json=[mid])).json()
        assert len(receipts) == 1
        print("PASS socket takeover, delivery ACK idempotence, receipt recovery")
        another = await login(receiver)
        await c.disconnect()
        req2 = await payload(cid, str(sender.id), key)
        result2 = await a.call("conversation:send", req2)
        assert result2["sequence"] == result["sequence"] + 1
        await asyncio.sleep(2)
        online = []
        for t in (rtoken, another):
            client, q = await connect(t)
            online.append((client,q))
            event = await get(q)
            assert event["id"] == result2["message_id"]
            assert (await client.call("message:ack", {"message_id": event["id"]}))["ok"]
        print("PASS offline two-device fanout, ordered sequence")
        if os.getenv("M64_LOAD"):
            from tests.load import run
            await sync.disconnect()
            await http.post("/auth/logout", headers={"Authorization": "Bearer " + sync_token})
            await run(a, online, str(sender.id), cid, key)
            return
        if os.getenv("M64_CHROME"):
            import json
            proc = await asyncio.create_subprocess_exec(
                "node", "tests/mailbox.mjs", cwd="../frontend", stdin=-1)
            await proc.communicate(json.dumps(dict(
                base=base, port=os.environ["M64_WEB_PORT"], key=key,
                account=str(receiver.id), token=rtoken, event=event,
            )).encode())
            assert proc.returncode == 0
            sent_back = await get(mine)
            assert sent_back["sender_id"] == str(receiver.id)
            assert "content" not in sent_back
            assert (await a.call("message:ack", dict(
                message_id=sent_back["id"], outcome="discarded_by_local_policy")))["ok"]
            r = await http.post("/messages/receipts", headers={"Authorization": "Bearer " + rtoken},
                                json=[sent_back["id"]])
            assert r.json() == []
            print("PASS local policy discard produced no receipt")
        else:
            print("SKIP Chromium: set M64_CHROME")
        async with AsyncSessionLocal.begin() as db:
            group = await create_group_conversation(db, sender.id, "test")
            await add_group_member(db, group.id, sender.id, receiver.id)
            offline = await create_member(db, "noinstall", "test", password)
            await add_group_member(db, group.id, sender.id, offline.id)
        for action in ("leave", "remove", "dissolve"):
            group_req = await payload(str(group.id), str(sender.id), key)
            result = await a.call("conversation:send", group_req)
            assert result["ok"]
            received = await get(online[0][1])
            assert received["id"] == result["message_id"]
            async with AsyncSessionLocal.begin() as db:
                if action == "leave":
                    await leave_group(db, group.id, receiver.id)
                elif action == "remove":
                    await remove_group_member(db, group.id, sender.id, receiver.id)
                else:
                    await dissolve_group(db, group.id, sender.id)
                if action != "dissolve":
                    await add_group_member(db, group.id, sender.id, receiver.id)
            stale = await online[0][0].call("message:ack", {"message_id": received["id"]})
            assert not stale["ok"]
            await sweep()
            async with AsyncSessionLocal() as db:
                targets = list(await db.scalars(select(Target).where(
                    Target.message_id == UUID(received["id"]), Target.user_id == receiver.id,
                    Target.device_id.is_not(None))))
                assert targets and all(t.state == "cancelled" for t in targets)
        print("PASS group no-device member, leave, rejoin, kick, dissolve, late ACK refusal")
        async with AsyncSessionLocal.begin() as db:
            from app.models import ConversationMember
            membership = await db.get(ConversationMember, (UUID(cid), sender.id))
            membership.membership_id = uuid4()
        assert (await http.post("/messages/receipts", headers=headers, json=[mid])).json() == []
        assert not (await a.call("conversation:send", req))["ok"]
        print("PASS sender membership change isolates receipts and retries")
        for client in clients:
            await client.disconnect()
        from tests import test_bearer_auth
        test_bearer_auth.BASE_URL = base
        await test_bearer_auth.main("m64sender", password)
    finally:
        for client in clients:
            await client.disconnect()
        await http.aclose()
        server.should_exit = True
        await task
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
