"""Run only through integration.sh resources."""
import asyncio
import json
import os
import tempfile
from hashlib import sha256
from datetime import timedelta
from pathlib import Path
from uuid import UUID, uuid4


async def exercise(http, headers, key, cid, sender, receiver, login, connect, get, token):
    from app.core import config
    from app.db.session import AsyncSessionLocal
    from app.models import Resource
    from app.messaging.models import Send
    from app.messaging.deduplication import fingerprint
    from app.resources import storage
    from app.resources.lifecycle import sweep, now
    from tests.test_reliable import identifier

    assert key["socket_protocol"] == 4
    chunk = config.RESOURCE_CHUNK_BYTES
    data = os.urandom(chunk + 28)
    tail = os.urandom(35)
    body = dict(purpose="attachment", size=chunk+7, length=len(data+tail))

    async def create():
        return await http.post("/resources/uploads", json=body, headers=headers)

    from unittest.mock import patch
    for limit, code in [("RESOURCE_USER_BYTES", 429), ("RESOURCE_TOTAL_BYTES", 507)]:
        with patch.object(config, limit, body["length"]-1):
            assert (await create()).status_code == code
    with patch.object(storage, "available", return_value=config.RESOURCE_FREE_BYTES):
        assert (await create()).status_code == 507
    for invalid in [dict(size=0), dict(size=config.RESOURCE_MAX_BYTES+1),
                    dict(length=1), dict(purpose="persistent"), dict(purpose="a2ui")]:
        assert (await http.post("/resources/uploads", json=body | invalid, headers=headers)).status_code == 422
    orphan = Path(config.RESOURCE_ROOT) / "staging" / uuid4().hex
    orphan.write_bytes(b"orphan")
    await sweep(True)
    assert not orphan.exists()
    link = orphan.with_name(uuid4().hex)
    link.symlink_to(Path(config.RESOURCE_ROOT) / ".milimili-resources")
    try:
        storage.remove(UUID(link.name))
    except OSError:
        assert link.is_symlink() and link.resolve().is_file()
    else:
        raise AssertionError("Followed symbolic link")
    finally:
        link.unlink()
    stale = UUID((await create()).json()["id"])
    async with AsyncSessionLocal.begin() as db:
        (await db.get(Resource, stale)).expires_at = now()-timedelta(seconds=1)
    await sweep()
    async with AsyncSessionLocal() as db:
        assert (await db.get(Resource, stale)).state == "deleted"
    print("PASS limits, orphan recovery, upload expiry")
    assert (await http.post("/resources/uploads", json=body)).status_code == 403
    assert (await http.post("/resources/uploads", json=body,
                            headers={"Origin": "http://localhost:5173"})).status_code == 401
    results = await asyncio.gather(*(create() for _ in range(5)))
    assert sorted(r.status_code for r in results) == [201, 201, 201, 429, 429]
    ids = sorted(r.json()["id"] for r in results if r.status_code == 201)
    extra = ids.pop()
    assert (await http.delete(f"/resources/{extra}/upload", headers=headers)).status_code == 204
    await sweep()
    unpublished = (await create()).json()["id"]
    for rid in [*ids, unpublished]:
        path = f"/resources/{rid}"
        async def put(index, content):
            return await http.put(f"{path}/chunks/{index}", headers=headers, content=content)

        assert (await put(1, tail)).status_code == 409
        assert (await put(0, tail)).status_code == 422
        assert (await put(0, data+b"x")).status_code == 413
        assert all(r.status_code == 200 for r in await asyncio.gather(put(0, data), put(0, data)))
        assert (await put(0, data[::-1])).status_code == 409
        assert (await http.get(path+"/upload", headers=headers)).json()["confirmed"] == len(data)
        assert (await http.post(path+"/complete", headers=headers)).status_code == 409
        assert (await put(1, tail)).status_code == 200
        async with AsyncSessionLocal() as db:
            row = await db.get(Resource, UUID(rid))
            storage.promote(row)  # simulate death after publication but before commit
        completed = await http.post(path+"/complete", headers=headers)
        assert completed.status_code == 200
        assert completed.json() == (await http.post(path+"/complete", headers=headers)).json()
    async with AsyncSessionLocal.begin() as db:
        (await db.get(Resource, UUID(unpublished))).expires_at = now()-timedelta(seconds=1)
    await sweep()
    assert UUID(unpublished) not in storage.inventory()
    print("PASS quota, concurrent duplicate, conflict, resume, completion recovery", flush=True)

    producer, _ = await connect(token)
    async def send(refs, gzip=False):
        mid = identifier()
        proc = await asyncio.create_subprocess_exec("node", "-e", """
        const [cid,mid,uid,k,refs,gzip]=JSON.parse(require('fs').readFileSync(0))
        const c=require('node:crypto'),iv=c.randomBytes(12)
        const cipher=c.createCipheriv('aes-256-gcm',Buffer.from(k.key,'base64'),iv)
        const aad=Buffer.from(JSON.stringify([4,k.key_id,cid,mid,uid,'message.create',null,0,null,false,refs]))
        cipher.setAAD(aad)
        const body=Buffer.from(JSON.stringify({version:1,operation:'message.create',type:'text',content:'fixture'.repeat(100),resource_ids:refs}))
        const coded=gzip?require('zlib').gzipSync(body):body
        const encrypted=Buffer.concat([cipher.update(Buffer.from([+gzip,body.length>>8,body.length&255])),cipher.update(coded),cipher.final(),cipher.getAuthTag()])
        const d=c.createDecipheriv('aes-256-gcm',Buffer.from(k.key,'base64'),iv)
        d.setAAD(aad);d.setAuthTag(encrypted.subarray(-16))
        const plain=Buffer.concat([d.update(encrypted.subarray(0,-16)),d.final()])
        const decoded=plain[0]?require('zlib').gunzipSync(plain.subarray(3)):plain.subarray(3)
        if(!decoded.equals(body)||plain.readUInt16BE(1)!==body.length)process.exit(1)
        console.log(JSON.stringify({protocol_version:4,key_id:k.key_id,nonce:iv.toString('base64'),ciphertext:encrypted.toString('base64')}))
        """, stdin=-1, stdout=-1)
        out, _ = await proc.communicate(json.dumps([cid, mid, str(sender.id), key, refs, gzip]).encode())
        assert proc.returncode == 0
        return dict(conversation_id=cid, client_message_id=mid, envelope=json.loads(out), resource_ids=refs)

    req = await send(ids, gzip=True)
    for version in (1, 2, 3):
        old = Send(client_message_id=req["client_message_id"], conversation_id=cid,
                   envelope=dict(req["envelope"], protocol_version=version))
        original = old.envelope.model_dump_json() if version == 1 else old.model_dump_json(exclude={"resource_ids"})
        assert fingerprint(old) == sha256(original.encode()).digest()
        assert "resource_ids" not in old.model_dump()
    print("PASS legacy fingerprints and omitted resource list")
    missing = await send(sorted([ids[0], str(uuid4())]))
    assert not (await producer.call("conversation:send", missing))["ok"]
    async with AsyncSessionLocal() as db:
        assert (await db.get(Resource, UUID(ids[0]))).state == "ready"
    for bad in [ids[::-1], ids*2, [], [ids[0].upper()], [str(uuid4())]*17]:
        result = await producer.call("conversation:send", dict(req, resource_ids=bad))
        assert result["error"] == "invalid_payload"
    accepted = await producer.call("conversation:send", req)
    assert accepted["ok"], accepted.get("error")
    assert (await producer.call("conversation:send", req))["duplicate"]
    assert not (await producer.call("conversation:send", await send(ids)))["ok"]
    await sweep()
    async with AsyncSessionLocal() as db:
        assert (await db.get(Resource, UUID(ids[0]))).state == "active"
    first, second = await login(receiver), await login(receiver)
    clients = [await connect(t) for t in (first, second)]
    for socket, events in clients:
        event = await get(events)
        assert event["resource_ids"] == ids
        assert (await socket.call("message:ack", {"message_id": event["id"]}))["ok"]
    print("PASS publish, retry, no-device wait, late device plan and message ACK", flush=True)
    def auth(t):
        return {"Authorization": "Bearer "+t}
    url = "/resources/"+ids[0]
    assert (await http.get(url+"/content", headers=headers)).status_code == 404
    late = await login(receiver)
    assert (await http.get(url+"/content", headers=auth(late))).status_code == 404
    for rng, expected in [("0-15",data[:16]), ("-35",tail), (f"{len(data)}-",tail), ("2-1",None), ("0-2,4-6",None)]:
        r = await http.get(url+"/content", headers={**auth(first),"Range":"bytes="+rng})
        assert r.status_code == (416 if expected is None else 206)
        if expected:
            assert r.content == expected
    async with AsyncSessionLocal() as db:
        opened = storage.download(await db.get(Resource, UUID(ids[0])))
    for t in (first, second):
        assert (await http.get(url+"/content", headers=auth(t))).content == data+tail
        assert (await http.post(url+"/ack", headers=auth(t))).status_code == 204
        await sweep()
    assert (await http.get(url+"/content", headers=auth(first))).status_code == 410
    assert opened.read() == data+tail
    opened.close()
    await sweep()
    assert (await http.post(url+"/ack", headers=auth(first))).status_code == 204
    assert (await http.get("/resources/"+ids[1]+"/content", headers=auth(first))).content == data+tail
    remaining = "/resources/"+ids[1]
    assert (await http.post("/auth/logout", headers=auth(first))).status_code == 200
    assert (await http.get(remaining+"/content", headers=auth(first))).status_code == 401
    from app.models import ConversationMember
    from sqlalchemy import select
    async with AsyncSessionLocal.begin() as db:
        member = await db.scalar(select(ConversationMember).where(
            ConversationMember.conversation_id == UUID(cid), ConversationMember.user_id == receiver.id))
        member.membership_id = uuid4()
    assert (await http.get(remaining+"/content", headers=auth(second))).status_code == 404
    assert (await http.post(remaining+"/ack", headers=auth(second))).status_code == 404
    async with AsyncSessionLocal.begin() as db:
        assert (await db.get(Resource, UUID(ids[0]))).state == "deleted"
        (await db.get(Resource, UUID(ids[1]))).expires_at = now()-timedelta(seconds=1)
    await sweep(True)
    assert not storage.inventory()
    print("PASS Range, separate device and resource ACK, active reader, expiry")


if __name__ == "__main__":
    assert os.environ["M64_TEST_ADDR"].startswith("127.0.0.1:")
    with tempfile.TemporaryDirectory() as root:
        os.environ["RESOURCE_ROOT"] = str(Path(root).resolve())
        from tests.test_reliable import main
        asyncio.run(main())
