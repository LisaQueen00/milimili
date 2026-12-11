import getpass

from tests.test_disable_user_http import request, login


def main():
    password = getpass.getpass(
        "Administrator password: "
    )

    status, token = login("administrator", password)

    print("Admin login:", status)
    assert status == 200

    try:
        status, admin, _ = request(
            "GET", "/auth/me", token=token
        )
        assert status == 200

        admin_id = admin["id"]

        # 不能禁用超级管理员
        status, _, _ = request(
            "PATCH",
            f"/users/{admin_id}/disable",
            token=token,
        )
        print("Disable super admin blocked:", status)
        assert status == 403

        # 不能通过普通接口修改超级管理员角色
        status, _, _ = request(
            "PATCH",
            f"/users/{admin_id}/role",
            {"role": "member"},
            token=token,
        )
        print("Demote super admin blocked:", status)
        assert status == 403

        # 不能通过成员密码重置接口修改管理员密码
        status, _, _ = request(
            "POST",
            f"/users/{admin_id}/reset-password",
            {"new_password": "temporary-test-password-123"},
            token=token,
        )
        print("Reset super admin password blocked:", status)
        assert status == 403

        # 无效角色不能分配
        status, _, _ = request(
            "PATCH",
            f"/users/{admin_id}/role",
            {"role": "unknown_role"},
            token=token,
        )
        print("Invalid role rejected:", status)
        assert status == 400

        # 确认管理员仍然正常登录
        status, _, _ = request(
            "GET", "/auth/me", token=token
        )
        print("Admin still authenticated:", status)
        assert status == 200

        print("All admin protection tests passed.")

    finally:
        request("POST", "/auth/logout", token=token)


if __name__ == "__main__":
    main()