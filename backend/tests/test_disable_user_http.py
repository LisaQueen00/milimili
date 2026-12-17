from uuid import uuid4
import asyncio
import getpass
import json
import secrets
from http.cookies import SimpleCookie
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from sqlalchemy import delete

from app.db.session import AsyncSessionLocal, engine
from app.models.user import User


BASE_URL = "http://127.0.0.1:8000"


def request(method, path, body=None, token=None):
    headers = {
        "Origin": "http://127.0.0.1:8000",
    }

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


def login(username, password):
    status, _, headers = request(
        "POST",
        "/auth/login",
        {"installation_id": str(uuid4()), "username": username, "password": password},
    )

    if status != 200:
        return status, None

    cookies = SimpleCookie()
    cookies.load(headers.get("Set-Cookie", ""))

    return status, cookies["milimili_session"].value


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

    username = f"test_{secrets.token_hex(6)}"
    password = secrets.token_urlsafe(24)

    admin_token = None
    member_token = None

    try:
        # 1. 管理员登录
        status, admin_token = login(
            "administrator", admin_password
        )
        print("Admin login:", status)

        if status != 200:
            raise RuntimeError("Administrator login failed")

        # 2. 创建临时 member
        status, user, _ = request(
            "POST",
            "/users",
            {
                "username": username,
                "display_name": "Disable HTTP Test",
                "password": password,
            },
            token=admin_token,
        )
        print("Create member:", status)

        if status != 201:
            raise RuntimeError("Member creation failed")

        user_id = user["id"]

        # 3. member 登录
        status, member_token = login(username, password)
        print("Member login before disable:", status)

        if status != 200:
            raise RuntimeError("Member login failed")

        # 4. 禁用前，Session 有效
        status, _, _ = request(
            "GET", "/auth/me", token=member_token
        )
        print("Member access before disable:", status)

        # 5. 管理员禁用该账户
        status, user, _ = request(
            "PATCH",
            f"/users/{user_id}/disable",
            token=admin_token,
        )
        print("Disable member:", status)
        print(
            "Status changed to disabled:",
            user.get("status") == "disabled",
        )

        # 6. 旧 Session 是否立即失效
        status, _, _ = request(
            "GET", "/auth/me", token=member_token
        )
        print("Old session after disable:", status)

        # 7. 是否禁止重新登录
        status, _, _ = request(
            "POST",
            "/auth/login",
            {"installation_id": str(uuid4()), "username": username, "password": password},
        )
        print("New login after disable:", status)

        # 8. 管理员自己的 Session 是否仍然有效
        status, _, _ = request(
            "GET", "/auth/me", token=admin_token
        )
        print("Admin still authenticated:", status)

    finally:
        if admin_token is not None:
            try:
                request(
                    "POST", "/auth/logout", token=admin_token
                )
                print("Admin test session logged out.")
            except Exception as exc:
                print("Admin logout failed:", type(exc).__name__)

        asyncio.run(cleanup(username))
        print("Test member cleaned up.")


if __name__ == "__main__":
    main()