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
            raw = response.read()
            return (
                response.status,
                json.loads(raw) if raw else None,
                response.headers,
            )
    except HTTPError as error:
        raw = error.read()
        return (
            error.code,
            json.loads(raw) if raw else None,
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
    old_password = secrets.token_urlsafe(24)
    new_password = secrets.token_urlsafe(24)

    admin_token = None
    member_tokens = []

    try:
        # 1. 管理员登录
        status, admin_token = login(
            "administrator", admin_password
        )
        print("Admin login:", status)

        if status != 200:
            raise RuntimeError("Administrator login failed")

        # 2. 创建临时成员
        status, user, _ = request(
            "POST",
            "/users",
            {
                "username": username,
                "display_name": "Password Reset HTTP Test",
                "password": old_password,
            },
            token=admin_token,
        )
        print("Create member:", status)

        if status != 201:
            raise RuntimeError("Member creation failed")

        user_id = user["id"]

        # 3. 使用旧密码登录
        status, member_token = login(username, old_password)
        print("Old password login before reset:", status)

        if status != 200:
            raise RuntimeError("Member login failed")

        member_tokens.append(member_token)

        # 4. 管理员重置密码
        status, _, _ = request(
            "POST",
            f"/users/{user_id}/reset-password",
            {"new_password": new_password},
            token=admin_token,
        )
        print("Reset password:", status)

        if status != 204:
            raise RuntimeError("Password reset failed")

        # 5. 旧 Session 必须失效
        status, _, _ = request(
            "GET", "/auth/me", token=member_token
        )
        print("Old session after reset:", status)

        # 6. 旧密码不能再登录
        status, _ = login(username, old_password)
        print("Old password after reset:", status)

        # 7. 新密码可以登录
        status, new_token = login(username, new_password)
        print("New password login:", status)

        if new_token is not None:
            member_tokens.append(new_token)

        # 8. 新 Session 可以获取当前用户
        if new_token is not None:
            status, user_info, _ = request(
                "GET", "/auth/me", token=new_token
            )
            print("New session authenticated:", status)
            print(
                "Correct member:",
                user_info.get("username") == username,
            )

    finally:
        for token in member_tokens:
            try:
                request("POST", "/auth/logout", token=token)
            except Exception:
                pass

        if admin_token is not None:
            try:
                request("POST", "/auth/logout", token=admin_token)
            except Exception:
                pass

        asyncio.run(cleanup(username))
        print("Test member cleaned up.")


if __name__ == "__main__":
    main()