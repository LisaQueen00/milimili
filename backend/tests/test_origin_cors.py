from fastapi.testclient import TestClient

from main import app


LOGIN_DATA = {
    "username": "nonexistent_test_user",
    "password": "invalid_test_password",
}


def main():
    with TestClient(app) as client:

        # 1. 可信来源发起实际 POST 请求
        trusted = client.post(
            "/auth/login",
            headers={
                "Origin": "http://localhost:5173",
            },
            json=LOGIN_DATA,
        )

        print("Trusted POST:", trusted.status_code)
        print(
            "Trusted CORS origin:",
            trusted.headers.get("access-control-allow-origin"),
        )
        print(
            "Trusted credentials:",
            trusted.headers.get(
                "access-control-allow-credentials"
            ),
        )

        assert trusted.status_code == 401
        assert (
            trusted.headers.get("access-control-allow-origin")
            == "http://localhost:5173"
        )
        assert (
            trusted.headers.get(
                "access-control-allow-credentials"
            )
            is None
        )

        # 2. 非可信来源发起实际 POST 请求
        untrusted = client.post(
            "/auth/login",
            headers={
                "Origin": "https://evil.example",
            },
            json=LOGIN_DATA,
        )

        print("Untrusted POST:", untrusted.status_code)
        print(
            "Untrusted CORS origin:",
            untrusted.headers.get("access-control-allow-origin"),
        )

        assert untrusted.status_code == 403
        assert (
            untrusted.headers.get("access-control-allow-origin")
            is None
        )

        # 3. 缺失 Origin 的 POST 请求
        missing = client.post(
            "/auth/login",
            json=LOGIN_DATA,
        )

        print("Missing Origin:", missing.status_code)
        assert missing.status_code == 401
        preflight = client.options("/auth/me", headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "Authorization",
        })
        assert preflight.status_code == 200
        assert "access-control-allow-credentials" not in preflight.headers
        assert "authorization" in preflight.headers["access-control-allow-headers"].lower()

        # 4. 只读请求不受 Origin Guard 限制
        public_get = client.get("/")

        print("Public GET:", public_get.status_code)
        assert public_get.status_code == 200

        print("All Origin + CORS tests passed.")


if __name__ == "__main__":
    main()
