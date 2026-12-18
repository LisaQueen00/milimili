from uuid import uuid4
import asyncio
import os
from getpass import getpass

import aiohttp
import socketio


BASE_URL = os.getenv(
    "MILIMILI_BASE_URL",
    "http://127.0.0.1:8000",
).rstrip("/")


async def main(username: str, password: str) -> None:

    sio = socketio.AsyncClient(reconnection=False)

    async with aiohttp.ClientSession(
        cookie_jar=aiohttp.DummyCookieJar(),
    ) as client:

        # 1. Bearer 模式登录
        async with client.post(
            f"{BASE_URL}/auth/login",
            json={
                "installation_id": str(uuid4()),
                "username": username,
                "password": password,
                "auth_mode": "bearer",
            },
        ) as response:
            assert response.status == 200, (
                f"Login failed: {response.status}"
            )

            assert "Set-Cookie" not in response.headers

            data = await response.json()

            token = data["token"]
            assert data["token_type"] == "Bearer"
            assert token

            print("[PASS] Bearer login without Cookie")

        headers = {
            "Authorization": f"Bearer {token}",
        }

        try:
            # 2. HTTP 身份查询
            async with client.get(
                f"{BASE_URL}/auth/me",
                headers=headers,
            ) as response:
                assert response.status == 200

                user = await response.json()
                assert user["id"] == data["id"]

                print("[PASS] HTTP authentication")

            # 3. Session 管理
            async with client.get(
                f"{BASE_URL}/auth/sessions",
                headers=headers,
            ) as response:
                assert response.status == 200

                sessions = await response.json()

                current = [
                    session
                    for session in sessions
                    if session["is_current"]
                ]

                assert len(current) == 1
                assert current[0]["client_type"] == "native"

                session_id = current[0]["id"]

                print("[PASS] Session management")

            legacy = socketio.AsyncClient(reconnection=False)
            try:
                await legacy.connect(
                    BASE_URL, transports=["websocket"], auth={"protocol_version": 2},
                    headers={"Origin": "http://localhost:5173", "Cookie": f"milimili_session={token}"},
                )
            except socketio.exceptions.ConnectionError:
                print("[PASS] Socket.IO cookie-only handshake rejected")
            else:
                raise AssertionError("Cookie-only connection accepted")
            finally:
                await legacy.disconnect()

            # 4. Socket.IO Token 鉴权
            await sio.connect(
                BASE_URL,
                auth={"token": token, "protocol_version": 2},
                transports=["websocket"],
            )

            assert sio.connected

            print("[PASS] Socket.IO authentication")

            # 5. 无效 Token 不允许回退到 Cookie
            async with client.get(
                f"{BASE_URL}/auth/me",
                headers={
                    "Authorization": "Bearer invalid-token",
                    "Cookie": f"milimili_session={token}",
                },
            ) as response:
                assert response.status == 401

                print("[PASS] No Cookie fallback")

            # 6. 无 Origin 的 Cookie 写操作应被拒绝
            async with client.post(
                f"{BASE_URL}/auth/logout",
                headers={
                    "Cookie": f"milimili_session={token}",
                },
            ) as response:
                assert response.status == 403

                print("[PASS] Cookie Origin protection")

            # 7. 主动撤销当前 Session
            async with client.delete(
                f"{BASE_URL}/auth/sessions/{session_id}",
                headers=headers,
            ) as response:
                assert response.status == 200
                assert "Set-Cookie" not in response.headers

                print("[PASS] Session revocation")

            # 8. 确认实时连接被断开
            for _ in range(50):
                if not sio.connected:
                    break

                await asyncio.sleep(0.1)

            assert not sio.connected

            print("[PASS] Realtime disconnection")

            # 9. 已撤销 Token 不再有效
            async with client.get(
                f"{BASE_URL}/auth/me",
                headers=headers,
            ) as response:
                assert response.status == 401

                print("[PASS] Revoked token rejected")

        finally:
            if sio.connected:
                await sio.disconnect()

            # 清理测试 Session，注销接口支持重复调用
            async with client.post(
                f"{BASE_URL}/auth/logout",
                headers=headers,
            ) as response:
                assert response.status == 200

    print("\n===== ALL TESTS PASSED =====")


if __name__ == "__main__":
    asyncio.run(main(input("Username: "), getpass("Password: ")))
