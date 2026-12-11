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
    operator_token = None
    final_token = None

    try:
        # 1. 超级管理员登录
        status, admin_token = login(
            "administrator",
            admin_password,
        )
        print("Admin login:", status)
        assert status == 200

        # 2. 创建临时普通成员
        status, user, _ = request(
            "POST",
            "/users",
            {
                "username": username,
                "display_name": "Role HTTP Test",
                "password": password,
            },
            token=admin_token,
        )
        print("Create member:", status)
        assert status == 201

        user_id = user["id"]

        # 3. 普通成员登录
        status, member_token = login(
            username,
            password,
        )
        print("Member login:", status)
        assert status == 200

        # 4. 超级管理员提升角色
        status, user, _ = request(
            "PATCH",
            f"/users/{user_id}/role",
            {"role": "operator"},
            token=admin_token,
        )
        print("Promote to operator:", status)
        assert status == 200
        assert user["role"] == "operator"

        # 5. 原 member Session 失效
        status, _, _ = request(
            "GET",
            "/auth/me",
            token=member_token,
        )
        print("Old member session:", status)
        assert status == 401

        # 6. 使用 operator 身份重新登录
        status, operator_token = login(
            username,
            password,
        )
        print("Operator login:", status)
        assert status == 200

        # 7. Operator 不允许修改角色
        status, _, _ = request(
            "PATCH",
            f"/users/{user_id}/role",
            {"role": "super_admin"},
            token=operator_token,
        )
        print("Operator role assignment denied:", status)
        assert status == 403

        # 8. 超级管理员降级该用户
        status, user, _ = request(
            "PATCH",
            f"/users/{user_id}/role",
            {"role": "member"},
            token=admin_token,
        )
        print("Demote to member:", status)
        assert status == 200
        assert user["role"] == "member"

        # 9. 原 operator Session 失效
        status, _, _ = request(
            "GET",
            "/auth/me",
            token=operator_token,
        )
        print("Old operator session:", status)
        assert status == 401

        # 10. 新的 member 登录成功
        status, final_token = login(
            username,
            password,
        )
        print("Final member login:", status)
        assert status == 200

        status, user_info, _ = request(
            "GET",
            "/auth/me",
            token=final_token,
        )
        print("Final session authenticated:", status)
        assert status == 200
        assert user_info["role"] == "member"

        print("Final role is member: True")
        print("All role tests passed.")

    finally:
        for token in (
            member_token,
            operator_token,
            final_token,
            admin_token,
        ):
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