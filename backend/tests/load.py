"""Paced two-device integration traffic, including drain time and ambiguous sends."""
import asyncio
import json
import time

from tests.test_reliable import identifier


async def run(a, online, sender, cid, key):
    for rate in (10, 50, 200):
        ids = [identifier() for _ in range(rate * 2)]
        proc = await asyncio.create_subprocess_exec(
            "node", "--input-type=module", "-e", """
            import fs from 'node:fs'
            const [cid,ids,sender,{key_id,key}]=JSON.parse(fs.readFileSync(0))
            const k=await crypto.subtle.importKey('raw',Buffer.from(key,'base64'),'AES-GCM',false,['encrypt'])
            const body=Buffer.from(JSON.stringify({type:'text',content:'x'.repeat(512)}))
            for(const mid of ids) {
              const iv=crypto.getRandomValues(new Uint8Array(12))
              const ct=await crypto.subtle.encrypt({name:'AES-GCM',iv,
                additionalData:Buffer.from(JSON.stringify([1,key_id,cid,mid,sender]))},k,body)
              console.log(JSON.stringify({conversation_id:cid,client_message_id:mid,envelope:{
                protocol_version:1,key_id,nonce:Buffer.from(iv).toString('base64'),
                ciphertext:Buffer.from(ct).toString('base64')}}))
            }""", stdin=-1, stdout=-1)
        data, _ = await proc.communicate(json.dumps([cid, ids, sender, key]).encode())
        requests = [json.loads(line) for line in data.splitlines()]
        assert len(requests) == len(ids)
        sent = {}
        delays = []
        duplicates = []
        accepted = []
        pending = []
        start = time.monotonic()

        async def send(req):
            sent[req["client_message_id"]] = time.monotonic()
            result = await a.call("conversation:send", req, timeout=30)
            if not result["ok"]:
                pending.append(result["error"])
            while not result["ok"] and result["error"] in {"pending", "unknown", "capacity"}:
                await asyncio.sleep(3)
                result = await a.call("conversation:send", req, timeout=30)
            assert result["ok"], result.get("error")
            accepted.append((result["sequence"], time.monotonic()))

        async def receive(client, q):
            seen = set()
            while len(seen) < len(ids):
                msg = await q.get()
                mid = msg["client_message_id"]
                if mid not in sent:
                    continue
                if mid not in seen:
                    delays.append((time.monotonic() - sent[mid]) * 1000)
                    seen.add(mid)
                else:
                    duplicates.append(mid)
                assert (await client.call("message:ack", {"message_id": msg["id"]}))["ok"]
            return time.monotonic()

        async with asyncio.timeout(180):
            readers = [asyncio.create_task(receive(*pair)) for pair in online]
            tasks = []
            for i, req in enumerate(requests):
                await asyncio.sleep(max(0, start + i / rate - time.monotonic()))
                tasks.append(asyncio.create_task(send(req)))
            await asyncio.gather(*tasks)
            finish = max(await asyncio.gather(*readers))
        assert len({seq for seq, _ in accepted}) == len(ids)
        print("LOAD", rate, "wire", len(data.splitlines()[0]), "count", len(ids),
              "initial pending", len(pending), "duplicates", len(duplicates),
              "accepted/s", round(len(ids)/(max(t for _, t in accepted)-start), 2),
              "acked copies/s", round(len(delays)/(finish-start), 2),
              "p50/p95 ms", [round(sorted(delays)[len(delays)*p//100-1], 1) for p in (50, 95)],
              flush=True)
