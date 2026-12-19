import asyncio
import os
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

import httpx
from sqlalchemy import select

from app.core.config import DATABASE_URL
from app.core.security import hash_password
from app.db.session import AsyncSessionLocal, engine
from app.models.device import Device
from app.models.session import Session
from app.models.user import User
from app.realtime.auth import authenticate_connection
from app.services.device_service import expire_devices
from main import app


async def main() -> str:
    address = os.environ["M64_TEST_ADDR"]
    assert address.startswith("127.0.0.1:") and f"@{address}/" in DATABASE_URL
    password = secrets.token_hex(20)
    async with AsyncSessionLocal.begin() as db:
        for name, role in (("administrator", "super_admin"), ("regular", "member")):
            db.add(User(username=name, display_name=name, role=role,
                        password_hash=hash_password(password)))
    install = uuid4()
    credentials = dict(username="regular", password=password, auth_mode="bearer")
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://test",
    ) as client:
        async def login(i=install):
            r = await client.post("/auth/login", json={**credentials, "installation_id": str(i)})
            assert r.status_code == 200, r.status_code
            return {"Authorization": "Bearer " + r.json()["token"]}

        async def state():
            async with AsyncSessionLocal() as db:
                return await db.scalar(select(Device).where(Device.installation_id == install))

        assert (await client.post("/auth/login", json=credentials)).status_code == 400
        one, two = await asyncio.gather(login(), login())
        original = await state()
        assert original.generation == 1
        assert len((await client.get("/auth/sessions", headers=one)).json()) == 2
        await client.post("/auth/logout", headers=one)
        assert not (await state()).disabled_at
        assert (await client.get("/auth/me", headers=one)).status_code == 401
        assert (await client.get("/auth/me", headers=two)).status_code == 200
        await client.post("/auth/logout", headers=two)
        assert (await state()).disabled_at
        third = await login()
        device = await state()
        assert device.id == original.id and device.generation == 2
        now = datetime.now(timezone.utc)
        async with AsyncSessionLocal.begin() as db:
            session = await db.scalar(select(Session).where(Session.device_generation == 2))
            session.expires_at = now - timedelta(seconds=1)
        assert (await client.get("/auth/me", headers=third)).status_code == 401
        assert not (await state()).disabled_at
        fourth = await login()
        assert (await state()).generation == 2
        other = await login(uuid4())
        async with AsyncSessionLocal.begin() as db:
            record = await db.get(Device, original.id)
            record.last_active_at = now - timedelta(days=91)
            await db.flush()
            await expire_devices(db)
        assert (await client.get("/auth/me", headers=fourth)).status_code == 401
        assert (await client.get("/auth/me", headers=other)).status_code == 200
        await login()
        assert (await state()).generation == 3
        management = {**credentials, "management": True}
        assert (await client.post("/auth/login", json=management)).status_code == 403
        management["username"] = "administrator"
        r = await client.post("/auth/login", json=management)
        token = r.json()["token"]
        headers = {"Authorization": "Bearer " + token}
        assert (await client.get("/auth/me", headers=headers)).status_code == 403
        assert (await client.post("/auth/chat-key", headers=headers)).status_code == 403
        assert not await authenticate_connection({}, {"token": token})
        assert (await client.post("/users", headers=headers, json=dict(
            username="created", display_name="test", password=password))).status_code == 201
        legacy = {**credentials, "installation_id": str(install), "auth_mode": "cookie"}
        origin = "http://localhost:5173"
        assert (await client.post("/auth/login", json=legacy, headers={"Origin": origin})).status_code == 422
        cookie = "milimili_session=" + other["Authorization"].split()[1]
        assert (await client.get("/auth/me", headers={"Cookie": cookie})).status_code == 401
        assert (await client.get("/auth/me")).status_code == 401
        assert (await client.get("/auth/me", headers={"Cookie": cookie, **one})).status_code == 401
        env = {"HTTP_COOKIE": cookie, "HTTP_ORIGIN": origin}
        assert not await authenticate_connection(env, {"protocol_version": 3})
        assert not await authenticate_connection(env, {"token": "invalid"})
        async def sign_in(name, secret):
            result = await client.post("/auth/login", json={
                "username": name, "password": secret, "installation_id": str(uuid4()),
            })
            assert result.status_code == 200
            return result.json()

        admin = await sign_in("administrator", password)
        admin_headers = {"Authorization": "Bearer " + admin["token"]}
        member = await sign_in("created", password)
        member_url = "/users/" + member["id"]
        new_password = secrets.token_hex(20)
        reset = await client.post(member_url + "/reset-password", headers=admin_headers,
                                  json={"new_password": new_password})
        assert reset.status_code == 204
        old = {"Authorization": "Bearer " + member["token"]}
        assert (await client.get("/auth/me", headers=old)).status_code == 401
        member = await sign_in("created", new_password)
        assert (await client.patch(member_url + "/disable", headers=admin_headers)).status_code == 200
        disabled = {"Authorization": "Bearer " + member["token"]}
        assert (await client.get("/auth/me", headers=disabled)).status_code == 401
        assert not await authenticate_connection({}, {"token": member["token"]})
        print("PASS password reset and disabled account session rejection")
        for i in range(11):
            r = await client.post("/auth/login", json={
                **credentials, "username": "m64_unknown",
            })
            assert r.status_code == (401 if i < 10 else 429)
        print("PASS login limit, management session key refusal")
    await engine.dispose()
    print("PASS device lifecycle, concurrent login, management restrictions, Bearer only")
    return password


if __name__ == "__main__":
    from tests.test_login_security_http import main as check_login

    check_login(asyncio.run(main()))
