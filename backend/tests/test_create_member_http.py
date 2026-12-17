from uuid import uuid4
import asyncio
import getpass
import json
import secrets
from http.cookies import SimpleCookie
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from sqlalchemy import delete, select

from app.db.session import AsyncSessionLocal, engine
from app.models.user import User


BASE_URL = "http://127.0.0.1:8000"


def request(method, path, body=None, token=None):
    headers = {}

    if body is not None:
        headers["Content-Type"] = "application/json"
        body = json.dumps(body).encode("utf-8")

    if token is not None:
        headers["Cookie"] = f"milimili_session={token}"

    req = Request(
        BASE_URL + path,
        data=body,
        headers=headers,
        method=method,
    )

    try:
        with urlopen(req) as response:
            return (
                response.status,
                json.loads(response.read()),
                response.headers,
            )
    except HTTPError as error:
        return (
            error.code,
            json.loads(error.read()),
            error.headers,
        )


async def cleanup(username):
    try:
        async with AsyncSessionLocal() as db:
            await db.execute(
                delete(User).where(User.username == username)
            )
            await db.commit()
    finally:
        await engine.dispose()


def main():
    admin_password = getpass.getpass(
        "Administrator password: "
    )

    # 临时测试用户，不使用真实家庭成员信息
    username = f"test_{secrets.token_hex(6)}"
    member_password = secrets.token_urlsafe(24)

    body = {
        "username": username,
        "display_name": "HTTP Test Member",
        "password": member_password,
    }

    token = None

    try:
        # 1. 未登录请求
        status, _, _ = request("POST", "/users", body)
        print("Anonymous create:", status)

        # 2. 管理员登录
        status, _, headers = request(
            "POST",
            "/auth/login",
            {
                "installation_id": str(uuid4()),
                "username": "administrator",
                "password": admin_password,
            },
        )

        print("Admin login:", status)

        if status != 200:
            raise RuntimeError("Admin login failed.")

        cookies = SimpleCookie()
        cookies.load(headers.get("Set-Cookie", ""))
        token = cookies["milimili_session"].value

        # 3. 正式创建测试成员
        status, data, _ = request(
            "POST", "/users", body, token
        )

        print("Create member:", status)
        print("Role is member:", data.get("role") == "member")
        print("Status is active:", data.get("status") == "active")
        print("Username matched:", data.get("username") == username)
        print("Password hash not exposed:", "password_hash" not in data)

        # 4. 再次创建相同用户名
        status, _, _ = request(
            "POST", "/users", body, token
        )

        print("Duplicate username:", status)

    finally:
        if token is not None:
            try:
                status, _, _ = request(
                    "POST", "/auth/logout", token=token
                )
                print("Admin logout:", status)
            except Exception as exc:
                print("Logout failed:", type(exc).__name__)

        asyncio.run(cleanup(username))
        print("Test member cleaned up.")


if __name__ == "__main__":
    main()