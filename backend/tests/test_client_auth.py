"""Run only via scripts/integration.sh client-auth."""
import asyncio
import hashlib
import json
import os
import secrets
import socket
from uuid import uuid4

import httpx
import socketio
import uvicorn
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from sqlalchemy import update, func

from app.db.session import AsyncSessionLocal
from app.models.session import ClientChallenge
from app.services.user_service import create_member
from main import socket_app


async def main():
    assert os.environ["M64_TEST_ADDR"].startswith("127.0.0.1:")
    password = secrets.token_hex(20)
    async with AsyncSessionLocal.begin() as db:
        admin = await create_member(db, "proofadmin", "Admin", password)
        admin.role = "super_admin"
        user = await create_member(db, "proofuser", "User", password)
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    base = f"http://127.0.0.1:{sock.getsockname()[1]}"
    server = uvicorn.Server(uvicorn.Config(socket_app, access_log=False, log_level="warning"))
    task = asyncio.create_task(server.serve(sockets=[sock]))
    http = httpx.AsyncClient(base_url=base)
    clients = []
    keys = {}

    async def login(name, installation=None, key=None, management=False):
        key = key or Ed25519PrivateKey.generate()
        response = await http.post("/auth/login", json=dict(
            username=name, password=password, management=management,
            installation_id=None if management else str(installation or uuid4()),
            client_key=key.public_key().public_bytes_raw().hex()))
        assert response.status_code == 200, response.status_code
        token = response.json()["token"]
        keys[token] = key
        return token

    def bearer(token):
        return {"Authorization": "Bearer " + token}

    async def sign(token, method, path, body=b""):
        r = await http.post("/auth/challenge", headers=bearer(token))
        assert r.status_code == 200, r.status_code
        nonce = r.json()["challenge"]
        text = "\n".join(["milimili-client-v1", nonce, hashlib.sha256(token.encode()).hexdigest(),
                          method, path, "", hashlib.sha256(body).hexdigest()])
        return nonce + "." + keys[token].sign(text.encode()).hex()

    async def request(token, method="GET", path="/auth/me", body=b"", proof=None):
        proof = proof or await sign(token, method, path, body)
        return await http.request(method, path, content=body, headers={
            **bearer(token), "X-Client-Proof": proof, "content-type": "application/json"})

    async def connect(token, proof, allowed):
        client = socketio.AsyncClient(reconnection=False)
        clients.append(client)
        try:
            await client.connect(base, auth=dict(token=token, protocol_version=4, proof=proof),
                                 transports=["websocket"])
        except socketio.exceptions.ConnectionError:
            assert not allowed
        else:
            assert allowed
        return client

    async def disconnected(client):
        for _ in range(50):
            if not client.connected:
                return
            await asyncio.sleep(.1)
        raise AssertionError("session not disconnected")

    try:
        while not server.started:
            if task.done():
                raise RuntimeError("server start failed")
            await asyncio.sleep(.05)
        installation = uuid4()
        legacy = await http.post("/auth/login",json=dict(username=user.username,password=password,
                                                       installation_id=str(installation)))
        assert legacy.status_code==400 and legacy.json()["detail"]=="client_upgrade_required"
        old_token = await login(user.username, installation)
        old_connection = await connect(old_token, await sign(old_token, "SOCKET", "4"), True)
        token = await login(user.username, installation)
        await disconnected(old_connection)
        assert (await http.post("/auth/challenge",headers=bearer(old_token))).status_code == 401
        print("PASS client upgrade and key replacement")
        operator = await login(admin.username)
        assert (await http.get("/auth/me", headers=bearer(token))).status_code == 401
        await connect(token, None, False)
        proof = await sign(token, "GET", "/auth/me")
        assert (await request(token, proof=proof[:65]+"0"*128)).status_code == 401
        assert (await request(operator, proof=proof)).status_code == 401
        results = await asyncio.gather(request(token, proof=proof), request(token, proof=proof))
        assert sorted(r.status_code for r in results) == [200, 401]
        expired = await sign(token, "GET", "/auth/me")
        async with AsyncSessionLocal.begin() as db:
            await db.execute(update(ClientChallenge).values(expires_at=func.now()))
        assert (await request(token, proof=expired)).status_code == 401
        assert (await request(token, "POST", "/auth/chat-key")).status_code == 200
        upload = b'{"purpose":"attachment","size":3,"length":31}'
        created = await request(token, "POST", "/resources/uploads", upload)
        assert created.status_code == 201
        path = "/resources/"+created.json()["id"]+"/chunks/0"
        block = bytes(31)
        signature = await sign(token, "PUT", path, block)
        assert (await request(token,"PUT",path,b"wrong",signature)).status_code == 401
        chunk = await http.put(path, content=block, headers={
            **bearer(token),"X-Client-Proof":signature,"Content-Type":"application/octet-stream"})
        assert chunk.status_code in (200,204), chunk.status_code
        previous = await login(user.username)
        rotated = await login(user.username, installation, keys[token])
        assert (await request(rotated)).status_code == 200
        assert (await request(previous)).status_code == 200
        old_client = await connect(token, await sign(token,"SOCKET","4"), True)
        await old_client.disconnect()
        sp = await sign(token, "SOCKET", "4")
        client = await connect(token, sp, True)
        await connect(token, sp, False)
        from tests.test_reliable import payload
        chat_key = (await request(token,"POST","/auth/chat-key")).json()
        direct = await request(token,"POST","/conversations/direct",json.dumps(
            {"target_user_id":str(admin.id)}).encode())
        cid = direct.json()["id"]
        msg = await payload(cid, str(user.id), chat_key, 3)
        accepted = await client.call("conversation:send",msg,timeout=8)
        assert accepted["ok"], accepted
        assert (await client.call("conversation:send",msg,timeout=8))["duplicate"]
        print("PASS signed chunk, reconnect, ordinary message and retry")
        old = await sign(token, "GET", "/auth/me")
        second = await login(user.username, installation, keys[token])
        sid = next(s["id"] for s in (await request(second, "GET", "/auth/sessions")).json() if s["is_current"])
        assert (await request(second, "DELETE", "/auth/sessions/"+sid)).status_code == 200
        await disconnected(client)
        for t in (token, second):
            assert (await http.post("/auth/challenge", headers=bearer(t))).status_code == 401
        assert (await request(token,proof=old)).status_code == 401
        token = await login(user.username, installation)
        client = await connect(token, await sign(token,"SOCKET","4"), True)
        target = "/users/"+str(user.id)
        assert (await request(token, "PATCH", target+"/disable")).status_code == 403
        held=await sign(token,"GET","/auth/me")
        held_socket=await sign(token,"SOCKET","4")
        assert (await request(operator,"PATCH",target+"/disable")).status_code == 200
        await disconnected(client)
        assert (await http.post("/auth/challenge",headers=bearer(token))).status_code == 401
        assert (await request(token,proof=held)).status_code==401
        await connect(token,held_socket,False)
        assert (await request(operator,"PATCH",target+"/enable")).status_code == 200
        assert (await request(token,proof=held)).status_code==401
        token = await login(user.username, installation)
        client = await connect(token, await sign(token,"SOCKET","4"), True)
        assert (await request(operator,"DELETE",target)).status_code == 204
        await disconnected(client)
        assert (await http.post("/auth/challenge",headers=bearer(token))).status_code == 401
        management = await login(admin.username,management=True)
        assert (await request(management)).status_code == 403
        data = json.dumps(dict(username=user.username,display_name="New",password=password)).encode()
        result = await request(management,"POST","/users",data)
        assert result.status_code == 201 and result.json()["id"] != str(user.id)
        assert (await request(management,"POST","/auth/logout")).status_code == 200
        print("PASS HTTP, Socket.IO, replay, expiry, account/device revocation, resources, management")
    finally:
        for client in clients:
            await client.disconnect()
        await http.aclose()
        server.should_exit = True
        await task


if __name__ == "__main__":
    asyncio.run(main())
