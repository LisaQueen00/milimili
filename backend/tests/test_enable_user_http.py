import asyncio
import getpass
import secrets

from tests.test_disable_user_http import (
    request,
    login,
    cleanup,
)


def main():
    admin_password = getpass.getpass(
        "Administrator password: "
    )

    username = f"test_{secrets.token_hex(6)}"
    password = secrets.token_urlsafe(24)

    admin_token = None
    member_token = None
    new_member_token = None

    try:
        # 1. 管理员登录
        status, admin_token = login(
            "administrator",
            admin_password,
        )
        print("Admin login:", status)
        assert status == 200

        # 2. 创建临时成员
        status, user, _ = request(
            "POST",
            "/users",
            {
                "username": username,
                "display_name": "Enable HTTP Test",
                "password": password,
            },
            token=admin_token,
        )
        print("Create member:", status)
        assert status == 201

        user_id = user["id"]

        # 3. 成员首次登录
        status, member_token = login(username, password)
        print("Member first login:", status)
        assert status == 200

        # 4. 管理员禁用成员
        status, user, _ = request(
            "PATCH",
            f"/users/{user_id}/disable",
            token=admin_token,
        )
        print("Disable member:", status)
        assert status == 200
        assert user["status"] == "disabled"

        # 5. 管理员重新启用成员
        status, user, _ = request(
            "PATCH",
            f"/users/{user_id}/enable",
            token=admin_token,
        )
        print("Enable member:", status)
        assert status == 200
        assert user["status"] == "active"

        # 6. 确认旧 Session 不会恢复
        status, _, _ = request(
            "GET",
            "/auth/me",
            token=member_token,
        )
        print("Old session after enable:", status)
        assert status == 401

        # 7. 重新使用密码登录
        status, new_member_token = login(
            username,
            password,
        )
        print("New login after enable:", status)
        assert status == 200

        # 8. 新 Session 可以正常访问
        status, user_info, _ = request(
            "GET",
            "/auth/me",
            token=new_member_token,
        )
        print("New session authenticated:", status)
        assert status == 200

        print(
            "Correct member:",
            user_info["username"] == username,
        )

    finally:
        for token in (member_token, new_member_token, admin_token):
            if token is not None:
                try:
                    request(
                        "POST",
                        "/auth/logout",
                        token=token,
                    )
                except Exception:
                    pass

        asyncio.run(cleanup(username))
        print("Test member cleaned up.")


if __name__ == "__main__":
    main()