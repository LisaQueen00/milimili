from uuid import uuid4
import getpass
import secrets

from fastapi.testclient import TestClient

from main import app


ORIGIN = "http://localhost:5173"


def main(admin_password: str) -> None:
    with TestClient(app) as client:
        # 1. 不存在的用户名
        response = client.post(
            "/auth/login",
            headers={"Origin": ORIGIN},
            json={
                "installation_id": str(uuid4()),
                "username": f"unknown_{secrets.token_hex(6)}",
                "password": "invalid-password",
            },
        )

        print("Unknown username:", response.status_code)
        assert response.status_code == 401

        # 2. 真实用户名，错误密码
        response = client.post(
            "/auth/login",
            headers={"Origin": ORIGIN},
            json={
                "installation_id": str(uuid4()),
                "username": "administrator",
                "password": "definitely-not-the-real-password",
            },
        )

        print("Wrong password:", response.status_code)
        assert response.status_code == 401

        # 3. 真实用户名，正确密码
        response = client.post(
            "/auth/login",
            headers={"Origin": ORIGIN},
            json={
                "installation_id": str(uuid4()),
                "username": "administrator",
                "password": admin_password,
            },
        )

        print("Correct password:", response.status_code)
        assert response.status_code == 200

        # 4. 确认服务端设置了安全 Cookie
        cookie_header = response.headers.get("set-cookie", "")

        print(
            "HttpOnly cookie:",
            "httponly" in cookie_header.lower(),
        )
        print(
            "Secure cookie:",
            "secure" in cookie_header.lower(),
        )

        assert "httponly" in cookie_header.lower()
        assert "secure" in cookie_header.lower()

        # 5. 撤销刚刚创建的管理员测试 Session
        cookie_pair = cookie_header.split(";", 1)[0]

        response = client.post(
            "/auth/logout",
            headers={
                "Origin": ORIGIN,
                "Cookie": cookie_pair,
            },
        )

        print("Admin logout:", response.status_code)
        assert response.status_code == 200

    print("Login security regression passed.")


if __name__ == "__main__":
    main(getpass.getpass("Administrator password: "))
