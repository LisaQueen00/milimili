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

        assert "set-cookie" not in response.headers
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["token_type"] == "Bearer"
        token = response.json()["token"]
        assert token

        response = client.post(
            "/auth/logout",
            headers={
                "Origin": ORIGIN,
                "Authorization": f"Bearer {token}",
            },
        )

        print("Admin logout:", response.status_code)
        assert response.status_code == 200

    print("Login security regression passed.")


if __name__ == "__main__":
    main(getpass.getpass("Administrator password: "))
